import { supabase } from "@/integrations/supabase/client";

export interface MyWalletAddresses {
  wallet_address: string | null;
  circle_wallet_address: string | null;
}

/**
 * The signed-in person's own wallet addresses. Wallet addresses are not
 * readable from the profiles table, so nobody can look up someone else's.
 */
export async function fetchMyWalletAddresses(): Promise<MyWalletAddresses> {
  const { data, error } = await supabase.rpc("my_wallet_addresses");
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return {
    wallet_address: row?.wallet_address ?? null,
    circle_wallet_address: row?.circle_wallet_address ?? null,
  };
}
