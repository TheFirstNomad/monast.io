import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, Wallet } from "lucide-react";
import { useWallet } from "@/hooks/useWallet";
import { supabase } from "@/integrations/supabase/client";
import { USDC_ADDRESS, ERC20_TRANSFER_ABI, toUsdcUnits, ARC_CHAIN_ID } from "@/lib/usdc";
import { ACTIVE_CHAIN } from "@/lib/chains";
import { useTreasuryAddress } from "@/hooks/useTreasuryAddress";
import { toast } from "sonner";
import { useChainId, useSwitchChain, useWriteContract, useWaitForTransactionReceipt, usePublicClient } from "wagmi";
import { MONAST_ESCROW_ABI, MONAST_ESCROW_ADDRESS, MONAST_ESCROW_CHAIN_ID, contractFundingBlocker } from "@/lib/monastEscrow";
import { sendUsdcPayment, resolvePayingWallet, resolveCirclePayment } from "@/lib/payments/sendUsdc";
import { useAuth } from "@/hooks/useAuth";
import { useContractAction, STEP_LABEL } from "@/hooks/useContractAction";
import { isSelfCustodyEmail } from "@/lib/session";

interface Props {
  escrowId: string;
  amount: number;
  onFunded?: () => void;
  /** Start the payment as soon as the button appears (used right after checkout opens the escrow). */
  autoStart?: boolean;
}


/**
 * Funds an existing escrow from the buyer's wallet - self-custody signs locally,
 * a Circle wallet signs through Circle - then the server verifies on-chain.
 */
export const EscrowFundButton = ({ escrowId, amount, onFunded, autoStart }: Props) => {
  const { address, connect } = useWallet();
  const { user } = useAuth();
  const [circleWallet, setCircleWallet] = useState(false);
  const [walletResolved, setWalletResolved] = useState(false);
  const [circlePaying, setCirclePaying] = useState(false);
  const chainId = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync, isPending } = useWriteContract();
  const [pendingHash, setPendingHash] = useState<`0x${string}` | undefined>();
  const [verifying, setVerifying] = useState(false);
  const [autoStarted, setAutoStarted] = useState(false);
  const { isSuccess, isLoading: mining } = useWaitForTransactionReceipt({ hash: pendingHash });
  const { treasury, error: treasuryError, loading: treasuryLoading } = useTreasuryAddress(
    "escrow",
    ARC_CHAIN_ID,
  );
  const contract = useContractAction();
  const publicClient = usePublicClient({ chainId: MONAST_ESCROW_CHAIN_ID });
  const [onchainListing, setOnchainListing] = useState<string | null>(null);
  // Exact price the contract will pull (read from getListing), so the USDC
  // approval always matches what fundEscrow transfers.
  const [contractPriceMicros, setContractPriceMicros] = useState<bigint | null>(null);
  const [settlementResolved, setSettlementResolved] = useState(false);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const busy = isPending || mining || verifying || circlePaying || contract.busy;

  // Listings registered on MonastEscrowV3 are funded straight into the contract
  // when the buyer pays the listed price from a self-custody wallet.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: esc, error: escrowError } = await supabase.from("escrows").select("ad_id, amount_usdc").eq("id", escrowId).maybeSingle();
      if (!esc || escrowError) {
        if (!cancelled) { setSettlementError("Could not load this escrow. Reload before paying."); setSettlementResolved(true); }
        return;
      }
      const { data: ad, error: adError } = await supabase.from("ads").select("onchain_listing_id, price_usdc").eq("id", esc.ad_id).maybeSingle();
      if (cancelled) return;
      const samePrice = ad && toUsdcUnits(Number(ad.price_usdc)) === toUsdcUnits(Number(esc.amount_usdc));
      if (!ad || adError) setSettlementError("Could not load the listing. Reload before paying.");
      else if (ad.onchain_listing_id && !samePrice) setSettlementError("Contract escrow requires the listed price. Ask the seller to publish the agreed price first.");
      else if (ad.onchain_listing_id) {
        // The contract pulls its own stored price, so never approve a different amount.
        let listing: any = null;
        try {
          listing = await publicClient?.readContract({
            address: MONAST_ESCROW_ADDRESS, abi: MONAST_ESCROW_ABI, functionName: "getListing", args: [ad.onchain_listing_id as `0x${string}`],
          } as any);
        } catch { /* reported below */ }
        if (cancelled) return;
        const blocker = contractFundingBlocker(listing, toUsdcUnits(Number(esc.amount_usdc)));
        if (blocker) setSettlementError(blocker);
        else setContractPriceMicros(BigInt(listing.priceUsdc));
      }
      setOnchainListing(ad?.onchain_listing_id ?? null);
      setSettlementResolved(true);
    })();
    return () => { cancelled = true; };
  }, [escrowId, publicClient]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    resolvePayingWallet(user.id).then((w) => {
      if (cancelled) return;
      setCircleWallet(!isSelfCustodyEmail(user.email) && Boolean(w.address));
      setWalletResolved(true);
    });
    return () => { cancelled = true; };
  }, [user]);



  // Circle wallets cannot sign locally: the server starts the transfer, the SDK
  // signs it, and we hand the resulting hash to the same verifier.
  const fundWithCircleWallet = async () => {
    setCirclePaying(true);
    try {
      const { txHash } = await sendUsdcPayment({
        purpose: "escrow_fund",
        referenceId: escrowId,
        isCircleWallet: true,
      });
      setPendingHash(txHash as `0x${string}`);
      toast.success("Payment sent. Waiting for confirmation…");
      await confirmOnServer(txHash);
    } catch (e: any) {
      toast.error(e?.message || "Payment failed");
    } finally {
      setCirclePaying(false);
    }
  };

  const fund = async () => {
    try {
      if (!settlementResolved || settlementError) throw new Error(settlementError ?? "Loading escrow payment details…");
      if (onchainListing) {
        if (!contractPriceMicros) throw new Error("Could not read this listing from the escrow contract. Reload before paying.");
        await contract.run({
          functionName: "fundEscrow",
          args: [onchainListing],
          approveMicros: contractPriceMicros,
          sync: { escrow_id: escrowId },
        });
        toast.success("Funds locked in the Monast escrow contract");
        onFunded?.();
        return;
      }
      if (circleWallet) { await fundWithCircleWallet(); return; }
      if (!address) { await connect(); return; }
      if (!treasury) {
        toast.error(treasuryError ?? "Escrow payments are unavailable right now");
        return;
      }
      if (chainId !== ARC_CHAIN_ID) {
        try { await switchChainAsync({ chainId: ARC_CHAIN_ID }); }
        catch { toast.error(`Please switch your wallet to ${ACTIVE_CHAIN.label}`); return; }
      }
      const hash = await writeContractAsync({
        address: USDC_ADDRESS,
        abi: ERC20_TRANSFER_ABI,
        functionName: "transfer",
        args: [treasury.address, toUsdcUnits(amount)],
        chainId: ARC_CHAIN_ID,
      } as any);
      setPendingHash(hash);
      toast.success("Payment sent. Waiting for confirmation…");
    } catch (e: any) {
      toast.error(e?.shortMessage || e?.message || "Payment failed");
    }
  };

  // Confirm on the server once mined. A 202 means "not deep enough yet" - keep polling.
  const confirmOnServer = async (txHash: string) => {
    setVerifying(true);
    try {
      for (let attempt = 0; attempt < 12; attempt++) {
        const { data, error } = await supabase.functions.invoke("escrow-confirm-funded", {
          body: { escrow_id: escrowId, tx_hash: txHash },
        });
        if (!error && !data?.error) {
          toast.success("Funds held in escrow");
          onFunded?.();
          return;
        }
        const message = (data?.error ?? error?.message ?? "") as string;
        if (data?.status === "confirming" || /still confirming/i.test(message)) {
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        toast.error(message || "Could not verify your deposit");
        return;
      }
      toast.error("Your deposit is taking longer than expected to confirm. Reload in a moment.");
    } finally {
      setVerifying(false);
      setPendingHash(undefined);
    }
  };

  // Self-heal: a Circle transfer that already moved the money (challenge closed
  // before we captured the id) is settled into escrow instead of being lost.
  useEffect(() => {
    if (!circleWallet || !walletResolved || !settlementResolved || onchainListing || settlementError || busy) return;
    let cancelled = false;
    (async () => {
      try {
        const resolved = await resolveCirclePayment("escrow_fund", escrowId);
        if (cancelled || !resolved.txHash) return;
        toast.info("Finishing a payment you already approved…");
        await confirmOnServer(resolved.txHash);
      } catch {
        // Nothing pending: the buyer simply hasn't paid yet.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [circleWallet, walletResolved, escrowId, settlementResolved, onchainListing, settlementError]);

  // Checkout hands off straight into payment so buyers never land on a pending row.
  useEffect(() => {
    if (!autoStart || autoStarted || !walletResolved || !settlementResolved || settlementError || treasuryLoading || busy) return;
    if (!circleWallet && !address) return;
    setAutoStarted(true);
    void fund();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, autoStarted, walletResolved, settlementResolved, settlementError, treasuryLoading, circleWallet, address]);


  useEffect(() => {
    if (!isSuccess || !pendingHash) return;
    void confirmOnServer(pendingHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuccess, pendingHash, escrowId]);

  if (settlementError || (treasuryError && !onchainListing)) {
    return (
      <div className="space-y-2">
        <Button disabled className="w-full gap-2 font-semibold py-5">
          <Wallet className="w-4 h-4" /> Escrow unavailable
        </Button>
        <p className="text-xs text-muted-foreground text-center">{settlementError ?? treasuryError}</p>
      </div>
    );
  }

  return (
    <Button onClick={fund} disabled={busy || treasuryLoading || !walletResolved || !settlementResolved} className="w-full gap-2 font-semibold py-5">
      {busy || treasuryLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
      {contract.busy
        ? STEP_LABEL[contract.step]
        : verifying
        ? "Verifying deposit…"
        : mining
          ? "Confirming payment…"
          : isPending
            ? "Awaiting wallet…"
            : treasuryLoading
              ? "Loading…"
              : !address && !circleWallet
                ? "Connect wallet to fund escrow"
                : `Fund escrow · ${amount.toLocaleString()} USDC`}
    </Button>
  );
};
