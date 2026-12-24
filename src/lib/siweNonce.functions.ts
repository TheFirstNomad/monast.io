import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";

/**
 * Issues a one-time nonce for wallet sign-in (Sign-In with Ethereum).
 * The nonce is stored server-side and consumed by the sign-in verification step.
 */
export const siweNonce = createServerFn({ method: "POST" }).handler(async () => {
  const url = process.env["SUPABASE_URL"];
  const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !serviceKey) throw new Error("Sign-in is not available right now.");

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 16 random bytes → hex (alphanumeric per EIP-4361)
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

  const { error } = await supabase.from("siwe_nonces").insert({ nonce });
  if (error) throw new Error(error.message);

  // best-effort cleanup of stale nonces (>15 min)
  await supabase
    .from("siwe_nonces")
    .delete()
    .lt("created_at", new Date(Date.now() - 15 * 60 * 1000).toISOString());

  return { nonce };
});
