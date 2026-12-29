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


/** True when createUser failed only because the account is already there. */
function isAlreadyExists(err: { message?: string; code?: string; status?: number } | null): boolean {
  if (!err) return false;
  const code = String(err.code ?? "").toLowerCase();
  const msg = String(err.message ?? "").toLowerCase();
  return code === "email_exists" || code === "user_already_exists" ||
    msg.includes("already been registered") || msg.includes("already registered") || msg.includes("already exists");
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

    // Find the account. profiles mirrors wallet_address, so one indexed read
    // answers it for any wallet that has signed in or been linked before.
    let userId: string | null = null;
    let signInEmail = email;
    {
      const { data: profile } = await supabase
        .from("profiles")
        .select("id")
        .ilike("wallet_address", address)
        .maybeSingle();
      if (profile?.id) {
        // The wallet may belong to an account that signs in another way
        // (e.g. Google); the session is opened for that account's own email.
        const { data: found, error: getErr } = await supabase.auth.admin.getUserById(profile.id);
        if (getErr || !found?.user) throw getErr ?? new Error("Account not found");
        const existingEmail = (found.user.email ?? "").toLowerCase();
        if (!existingEmail) throw new Error("This account cannot sign in with a wallet");
        userId = profile.id;
        signInEmail = existingEmail;
      }
    }

    if (!userId) {
      // No password is ever set. "Already exists" simply means the wallet's
      // account was created earlier; the link below resolves its id.
      const { error: createErr } = await supabase.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { wallet_address: address, display_name: `${address.slice(0, 6)}…${address.slice(-4)}` },
      });
      if (createErr && !isAlreadyExists(createErr)) throw createErr;
    }

    // Open the session with a one-time admin link, for every kind of account.
    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
    );
    const { data: link, error: linkErr } = await supabase.auth.admin.generateLink({
      type: "magiclink",
      email: signInEmail,
    });
    const tokenHash = (link?.properties as { hashed_token?: string } | null)?.hashed_token;
    const linkUserId = link?.user?.id ?? null;
    if (linkErr || !tokenHash || !linkUserId || (userId && linkUserId !== userId)) {
      throw linkErr ?? new Error("Could not start the session");
    }
    userId = linkUserId;
    const { data: otp, error: otpErr } = await anonClient.auth.verifyOtp({
      type: "magiclink",
      token_hash: tokenHash,
    });
    if (otpErr || !otp?.session || otp.session.user?.id !== userId) {
      throw otpErr ?? new Error("Could not start the session");
    }
    const session = otp.session;

    // Make sure wallet_address is mirrored on profile
    await supabase
      .from("profiles")
      .update({ wallet_address: address })
      .eq("id", userId);

    return new Response(
      JSON.stringify({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        address,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    // The detail stays in the server log; the browser gets a generic message.
    console.error("siwe-verify failed", (e as Error)?.message ?? e);
    return new Response(JSON.stringify({ error: "Wallet sign-in failed. Please try again." }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
