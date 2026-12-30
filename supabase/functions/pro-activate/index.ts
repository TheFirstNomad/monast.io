// Activates a Pro Seller subscription only after the USDC payment to the
// revenue treasury is verified on-chain from one of the caller's own wallets.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { verifyUsdcTransfer } from "../_shared/tx-verify.ts";
import { getTreasuryAddress } from "../_shared/treasury.ts";
import { defaultArcChainId } from "../_shared/arc-chains.ts";
import { checkUserRateLimit, rateLimitBody } from "../_shared/user-rate-limit.ts";

const PRO_PRICE_USDC = 5;
const PRO_DURATION_DAYS = 30;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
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

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const txHash = String(body?.tx_hash ?? "");
  const from = String(body?.from_address ?? "").toLowerCase();
  // One chain only: any chain_id sent by the browser is ignored.
  const chainId = defaultArcChainId();
  if (!/^0x[0-9a-f]{64}$/i.test(txHash)) return json({ error: "Invalid tx_hash" }, 400);
  if (!/^0x[0-9a-f]{40}$/.test(from)) return json({ error: "Invalid from_address" }, 400);
  if (!Number.isInteger(chainId) || chainId <= 0) return json({ error: "Invalid chain_id" }, 400);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const rl = await checkUserRateLimit(admin, userId, "pro-activate");
  if (!rl.ok) return json(rateLimitBody(rl), 429);

  // The paying wallet must belong to the caller.
  const [{ data: prof }, { data: linked }] = await Promise.all([
    admin.from("profiles").select("wallet_address, circle_wallet_address").eq("id", userId).maybeSingle(),
    admin.from("user_wallets").select("address").eq("user_id", userId),
  ]);
  const mine = new Set(
    [prof?.wallet_address, prof?.circle_wallet_address, ...(linked ?? []).map((w) => w.address)]
      .filter(Boolean).map((a) => String(a).toLowerCase()),
  );
  if (!mine.has(from)) return json({ error: "Pay from a wallet linked to your account" }, 403);

  let treasury: string;
  try { treasury = await getTreasuryAddress(admin, "revenue", chainId); }
  catch { return json({ error: "Payments are not available on this network" }, 400); }

  const check = await verifyUsdcTransfer({
    chainId, txHash, expectedTo: treasury, expectedAmountUsdc: PRO_PRICE_USDC, expectedFrom: from,
    notBeforeMs: Date.now() - 60 * 60 * 1000,
  });
  if (!check.ok && check.retryable) return json({ error: check.error, retryable: true }, 503);
  if (!check.ok) return json({ error: `payment verification failed: ${check.error}` }, 400);

  // One payment buys one paid feature: refuse a transfer already used to
  // feature a listing. The database trigger guard_fee_tx_single_use enforces
  // the same rule (and covers two requests arriving at once).
  const { data: usedForPromo } = await admin.from("promotions").select("id").ilike("tx_hash", txHash).limit(1);
  if (usedForPromo?.length) return json({ error: "This payment was already used" }, 409);

  const expiresAt = new Date(Date.now() + PRO_DURATION_DAYS * 86_400_000).toISOString();
  const { data: sub, error } = await admin.from("pro_subscriptions").insert({
    user_id: userId, amount_usdc: PRO_PRICE_USDC, expires_at: expiresAt, tx_hash: txHash.toLowerCase(), status: "active",
  }).select("id, expires_at, status").single();
  if (error) {
    if (error.code === "23505") return json({ error: "This payment was already used" }, 409);
    return json({ error: "Could not activate the subscription" }, 500);
  }
  await admin.from("profiles").update({ pro_until: expiresAt }).eq("id", userId);
  return json({ ok: true, subscription: sub });
});
