// Links a browser wallet to the signed-in account, only after the wallet
// signs a message naming that account. Profiles' wallet fields are not
// client-writable, so this is the only way a non-wallet login gains one.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { recoverMessageAddress } from "https://esm.sh/viem@2.21.55";
import { z } from "npm:zod@3.23.8";
import { checkUserRateLimit, rateLimitBody } from "../_shared/user-rate-limit.ts";

const MAX_AGE_MS = 10 * 60 * 1000;

const Body = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  issued_at: z.number().int().positive(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/).max(2000),
});

// Mirrored in src/lib/walletLink.ts.
function linkMessage(address: string, userId: string, issuedAt: number) {
  return `Monast: link this wallet to my account\nWallet: ${address.toLowerCase()}\nAccount: ${userId}\nIssued: ${issuedAt}`;
}

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
  const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } }, auth: { persistSession: false },
  });
  const { data: u, error: uErr } = await userClient.auth.getUser();
  if (uErr || !u?.user) return json({ error: "Unauthorized" }, 401);
  const userId = u.user.id;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Invalid request", fields: parsed.error.flatten().fieldErrors }, 400);
  const address = parsed.data.address.toLowerCase();
  const { issued_at: issuedAt, signature } = parsed.data;
  if (Math.abs(Date.now() - issuedAt) > MAX_AGE_MS) return json({ error: "This request expired. Try again." }, 400);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const rl = await checkUserRateLimit(admin, userId, "wallet-link");
  if (!rl.ok) return json(rateLimitBody(rl), 429);

  let recovered = "";
  try {
    recovered = (await recoverMessageAddress({
      message: linkMessage(address, userId, issuedAt),
      signature: signature as `0x${string}`,
    })).toLowerCase();
  } catch {
    return json({ error: "Could not verify the wallet signature" }, 400);
  }
  if (recovered !== address) return json({ error: "The signature does not match this wallet" }, 403);

  // A wallet belongs to one account only.
  const { data: taken } = await admin
    .from("profiles").select("id")
    .or(`wallet_address.ilike.${address},circle_wallet_address.ilike.${address}`)
    .neq("id", userId).limit(1);
  if (taken && taken.length > 0) {
    return json({ error: "This wallet already has its own Monast account" }, 409);
  }

  const { error: updErr } = await admin.from("profiles").update({ wallet_address: address }).eq("id", userId);
  if (updErr) {
    if (updErr.code === "23505") return json({ error: "This wallet already has its own Monast account" }, 409);
    return json({ error: "Could not link the wallet" }, 500);
  }
  await admin.from("user_wallets").upsert(
    { user_id: userId, address, kind: "external", is_primary: false, label: "Linked wallet" },
    { onConflict: "user_id,address" },
  );
  return json({ ok: true, address });
});
