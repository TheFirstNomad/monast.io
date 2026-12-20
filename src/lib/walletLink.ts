import { supabase } from "@/integrations/supabase/client";

// Mirrored in supabase/functions/wallet-link/index.ts.
export function linkMessage(address: string, userId: string, issuedAt: number) {
  return `Monast: link this wallet to my account\nWallet: ${address.toLowerCase()}\nAccount: ${userId}\nIssued: ${issuedAt}`;
}

type Sign = (args: { account: `0x${string}`; message: string }) => Promise<string>;

/**
 * Links a browser wallet to the signed-in account. The wallet signs a message
 * naming the account, and the server records the address only if it matches.
 */
export async function linkWalletToAccount(address: string, userId: string, sign: Sign): Promise<string> {
  const issuedAt = Date.now();
  const signature = await sign({
    account: address as `0x${string}`,
    message: linkMessage(address, userId, issuedAt),
  });
  const { data, error } = await supabase.functions.invoke("wallet-link", {
    body: { address, issued_at: issuedAt, signature },
  });
  if (error || !data?.ok) {
    let msg = data?.error as string | undefined;
    if (!msg && error && "context" in error) {
      try { msg = (await (error as any).context.json())?.error; } catch { /* keep default */ }
    }
    throw new Error(msg || "Could not link this wallet");
  }
  return data.address as string;
}
