import { fetchMyWalletAddresses } from "@/lib/myWallets";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { isSelfCustodyEmail } from "@/lib/session";

interface WalletLookup {
  address: string | null;
  walletId: string | null;
  /** True only when we could not read either source, so "no wallet" is unproven. */
  failed: boolean;
}

/**
 * Reads the signed-in user's hosted wallet from the two places the browser is
 * allowed to see: the profile's wallet address and the user's own wallet list.
 * `circle_wallet_id` on `profiles` is server-only, so it is never selected here.
 */
async function readWallet(userId: string): Promise<WalletLookup> {
  const [profile, wallets] = await Promise.all([
    fetchMyWalletAddresses()
      .then((data) => ({ data, error: null as unknown }))
      .catch((error: unknown) => ({ data: null, error })),
    supabase
      .from("user_wallets")
      .select("address, circle_wallet_id")
      .eq("user_id", userId)
      .eq("kind", "email_circle"),
  ]);

  const rows = ((wallets.data ?? []) as unknown as { address: string | null; circle_wallet_id: string | null }[]);
  const profileAddress = (profile.data as { circle_wallet_address?: string | null } | null)?.circle_wallet_address ?? null;
  const address = profileAddress ?? rows.find((r) => r.address)?.address ?? null;
  const match = address
    ? rows.find((r) => r.circle_wallet_id && r.address && r.address.toLowerCase() === address.toLowerCase())
    : null;
  const walletId = match?.circle_wallet_id ?? rows.find((r) => r.circle_wallet_id)?.circle_wallet_id ?? null;

  // An error on a source that returned nothing is not proof that no wallet exists.
  const failed = !address && Boolean(profile.error || wallets.error);
  return { address, walletId, failed };
}

/**
 * Read-only view of the signed-in user's hosted (Circle) wallet state.
 * Self-custody sessions are reported as `selfCustody` and never need onboarding.
 *
 * Readiness is keyed on the wallet ADDRESS. A failed lookup is reported as
 * `lookupFailed`, never as "no wallet": the app only asks someone to set up a
 * wallet after both sources were read cleanly and the backend repair found none.
 */
export const useCircleWallet = () => {
  const { user, loading } = useAuth();
  const [address, setAddress] = useState<string | null>(null);
  const [walletId, setWalletId] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [lookupFailed, setLookupFailed] = useState(false);
  const repairedFor = useRef<string | null>(null);

  const selfCustody = isSelfCustodyEmail(user?.email);

  const refresh = useCallback(async () => {
    if (!user || selfCustody) {
      setAddress(null);
      setWalletId(null);
      setLookupFailed(false);
      setChecking(false);
      return;
    }

    let found = await readWallet(user.id);

    // One silent repair per signed-in user: a wallet that exists at Circle but
    // was never saved (or lost its id) is re-read from Circle and written back.
    if (!found.failed && (!found.address || !found.walletId) && repairedFor.current !== user.id) {
      repairedFor.current = user.id;
      try {
        await supabase.functions.invoke("circle-transfer", { body: { action: "resync" } });
        const again = await readWallet(user.id);
        if (!again.failed) found = again;
      } catch {
        // Payments run the same repair server-side, so this is not fatal.
      }
    }

    setAddress(found.address);
    setWalletId(found.walletId);
    setLookupFailed(found.failed);
    setChecking(false);
  }, [user, selfCustody]);

  useEffect(() => {
    if (loading) return;
    void refresh();
  }, [loading, refresh]);

  return {
    /** True while the wallet lookup is in flight. */
    checking: loading || checking,
    selfCustody,
    address,
    walletId,
    /** The lookup itself failed, so the wallet state is unknown. */
    lookupFailed,
    /** Ready to fund escrow: either self-custody, or a provisioned Circle wallet. */
    ready: selfCustody || Boolean(address),
    /** Signed-in hosted user with no wallet at all, confirmed by a clean lookup. */
    needsSetup: Boolean(user) && !selfCustody && !address && !lookupFailed,
    refresh,
  };
};
