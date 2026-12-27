import { createClient } from "npm:@supabase/supabase-js@2.45.0";
import { verifyMessage, getAddress } from "npm:viem@2.21.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const WALLET_EMAIL_DOMAIN = "wallet.monast.io";

// Only these hosts may request a monast.io wallet sign-in.
const ALLOWED_HOSTS = new Set([
  "monast.io",
  "www.monast.io",
  "monast-secure-swap.lovable.app",
]);

// The stable ID of THIS project only, supplied as a backend secret. A wildcard
// would let any other Lovable project relay a signed message here.
const PREVIEW_PROJECT_ID = (Deno.env.get("PREVIEW_PROJECT_ID") ?? "").toLowerCase().trim();

function hostAllowed(host: string): boolean {
  const h = host.toLowerCase();
  if (ALLOWED_HOSTS.has(h)) return true;
  const bare = h.split(":")[0];
  if (ALLOWED_HOSTS.has(bare)) return true;
  if (!PREVIEW_PROJECT_ID) return false;
  // Only this project's own in-editor preview / sandbox hosts.
  return bare === `${PREVIEW_PROJECT_ID}.lovableproject.com` ||
    bare === `id-preview--${PREVIEW_PROJECT_ID}.lovable.app` ||
    bare === `preview--${PREVIEW_PROJECT_ID}.lovable.app`;
}


function parseSiwe(message: string) {
  // Minimal EIP-4361 parsing - pulls out the fields we need to validate.
  const addressMatch = message.match(/\n([0-9a-fA-FxX]{42})\n\n/);
  const nonceMatch = message.match(/\nNonce: ([A-Za-z0-9]+)/);
  const issuedAtMatch = message.match(/\nIssued At: (\S+)/);
  const domainMatch = message.match(/^(\S+) wants you to sign in/);
  const uriMatch = message.match(/\nURI: (\S+)/);
  if (!addressMatch || !nonceMatch || !issuedAtMatch || !domainMatch || !uriMatch) {
    throw new Error("Malformed SIWE message");
  }
  const domain = domainMatch[1];
  let uriHost: string;
  try {
    uriHost = new URL(uriMatch[1]).host;
  } catch {
    throw new Error("Malformed SIWE URI");
  }
  // Domain binding: the signed domain must be one of ours and match the URI host.
  if (!hostAllowed(domain) || domain.toLowerCase() !== uriHost.toLowerCase()) {
    throw new Error("SIWE domain not allowed");
  }
  return {
    address: getAddress(addressMatch[1]),
    nonce: nonceMatch[1],
    issuedAt: new Date(issuedAtMatch[1]),
    domain,
  };
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { message, signature } = await req.json();
    if (typeof message !== "string" || typeof signature !== "string") {
      return new Response(JSON.stringify({ error: "Invalid body" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { address, nonce, issuedAt } = parseSiwe(message);

    // Issued-at must be within the last 10 minutes
    if (Date.now() - issuedAt.getTime() > 10 * 60 * 1000) {
      throw new Error("SIWE message expired");
    }

    // Verify signature
    const ok = await verifyMessage({
      address: address as `0x${string}`,
      message,
      signature: signature as `0x${string}`,
    });
    if (!ok) throw new Error("Bad signature");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Consume nonce atomically (must exist and not be used)
    const { data: consumed, error: consumeErr } = await supabase
      .from("siwe_nonces")
      .update({ used_at: new Date().toISOString(), address })
      .eq("nonce", nonce)
      .is("used_at", null)
      .select("nonce")
      .maybeSingle();
    if (consumeErr) throw consumeErr;
    if (!consumed) throw new Error("Invalid or already-used nonce");

    // Deterministic placeholder email keyed by address
    const email = `${address.toLowerCase()}@${WALLET_EMAIL_DOMAIN}`;

    // Strong password (used internally only)
    const pwBytes = new Uint8Array(32);
    crypto.getRandomValues(pwBytes);
    const password = Array.from(pwBytes, (b) => b.toString(16).padStart(2, "0")).join("");

    // Find an existing wallet user.
    // Fast path: profiles mirrors wallet_address, so one indexed read usually
    // answers it. Fallback: page through the admin user list (listUsers is
    // paginated - a single page would miss users once the project grows).
    let userId: string | null = null;
    {
      const { data: profile } = await supabase
        .from("profiles")
        .select("id")
        .ilike("wallet_address", address)
        .maybeSingle();
      if (profile?.id) userId = profile.id;
    }

    if (!userId) {
      const perPage = 200;
      for (let page = 1; page <= 50; page++) {
        const { data: list, error: listErr } = await supabase.auth.admin.listUsers({
          page,
          perPage,
        });
        if (listErr) throw listErr;
        const users = list?.users ?? [];
        const existing = users.find((u) => u.email?.toLowerCase() === email);
        if (existing) {
          userId = existing.id;
          break;
        }
        if (users.length < perPage) break;
      }
    }


    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
    );
    type Session = { access_token: string; refresh_token: string };
    let session: Session | null = null;

    if (!userId) {
      const { data: created, error: createErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { wallet_address: address, display_name: `${address.slice(0, 6)}…${address.slice(-4)}` },
      });
      if (createErr) throw createErr;
      userId = created.user!.id;
    } else {
      // The wallet may be linked to an account that signs in another way
      // (e.g. Google). Never reset that account's password: sign into it with
      // a one-time admin link instead, as circle-social does.
      const { data: found, error: getErr } = await supabase.auth.admin.getUserById(userId);
      if (getErr || !found?.user) throw getErr ?? new Error("Account not found");
      const existingEmail = (found.user.email ?? "").toLowerCase();
      if (existingEmail !== email) {
        if (!existingEmail) throw new Error("This account cannot sign in with a wallet");
        const { data: link, error: linkErr } = await supabase.auth.admin.generateLink({
          type: "magiclink",
          email: existingEmail,
        });
        const tokenHash = (link?.properties as { hashed_token?: string } | null)?.hashed_token;
        if (linkErr || !tokenHash || link?.user?.id !== userId) {
          throw new Error("Could not start the session");
        }
        const { data: otp, error: otpErr } = await anonClient.auth.verifyOtp({
          type: "magiclink",
          token_hash: tokenHash,
        });
        if (otpErr || !otp?.session) throw new Error("Could not start the session");
        session = otp.session;
      } else {
        // Wallet-only account: reset its internal password to sign in.
        const { error: updErr } = await supabase.auth.admin.updateUserById(userId, { password });
        if (updErr) throw updErr;
      }
    }

    // Make sure wallet_address is mirrored on profile
    await supabase
      .from("profiles")
      .update({ wallet_address: address })
      .eq("id", userId);

    if (!session) {
      // Mint a session by signing in with the just-set password
      const { data: signIn, error: signInErr } = await anonClient.auth.signInWithPassword({
        email,
        password,
      });
      if (signInErr || !signIn.session) throw signInErr ?? new Error("Could not start the session");
      session = signIn.session;
    }

    return new Response(
      JSON.stringify({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        address,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
