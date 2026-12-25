// An agent's wallet is trusted only when it is one of the wallets its owner
// has proven: the wallet they signed in with or their Circle wallet. Anything
// else is a self-declared address and must never authorize a payment.

export interface OwnerWallets {
  wallet_address?: string | null;
  circle_wallet_address?: string | null;
}

/** Case-insensitive match against the owner's proven wallets. */
export function walletMatchesOwner(wallet: string | null | undefined, owner: OwnerWallets | null | undefined): boolean {
  const w = String(wallet ?? "").trim().toLowerCase();
  if (!w || !owner) return false;
  return [owner.wallet_address, owner.circle_wallet_address]
    .filter((a): a is string => typeof a === "string" && a.trim().length > 0)
    .some((a) => a.trim().toLowerCase() === w);
}

/** Loads the owner's profile and checks the wallet against it. */
export async function isAgentWalletProven(
  svc: any,
  ownerUserId: string | null | undefined,
  wallet: string | null | undefined,
): Promise<boolean> {
  if (!ownerUserId) return false;
  const { data } = await svc
    .from("profiles")
    .select("wallet_address, circle_wallet_address")
    .eq("id", ownerUserId)
    .maybeSingle();
  return walletMatchesOwner(wallet, data);
}
