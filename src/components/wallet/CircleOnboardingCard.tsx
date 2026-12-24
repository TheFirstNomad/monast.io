import { useState } from "react";
import { useNavigate } from "@/lib/router-compat";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useCircleWallet } from "@/hooks/useCircleWallet";
import { Check, Loader2, ShieldCheck, Wallet } from "lucide-react";

interface Props {
  /** Optional extra line explaining why the wallet is needed right now. */
  reason?: string;
  className?: string;
  /** Show a confirmation card when the wallet is already usable. */
  showWhenReady?: boolean;
}

/**
 * Onboarding step for signed-in buyers who have no Circle wallet at all.
 * Google sign-in creates the wallet automatically, so anyone with a wallet
 * address sees nothing here - never the legacy PIN setup dialog.
 */
export const CircleOnboardingCard = ({ reason, className = "", showWhenReady = false }: Props) => {
  const { checking, needsSetup, address, selfCustody, lookupFailed, refresh } = useCircleWallet();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const [retrying, setRetrying] = useState(false);

  // Google wallets are created or reconnected by signing in with Google again:
  // that sign-in re-reads the wallet from Circle or finishes its setup. The old
  // PIN setup is never offered, because it does not suit a Google wallet.
  const continueWithGoogle = async () => {
    setLeaving(true);
    try {
      await signOut();
    } finally {
      navigate("/auth?method=google", { replace: true });
    }
  };

  // Nothing to show for self-custody users or wallets that already exist.
  if (selfCustody) return null;

  // We could not read the wallet. That is not the same as having no wallet, so
  // never send the person through setup: offer a retry instead.
  if (lookupFailed && !checking) {
    return (
      <div className={`bg-card border border-border rounded-xl p-5 flex items-center gap-3 ${className}`}>
        <div className="w-8 h-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
          <Wallet className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">We could not check your wallet</p>
          <p className="text-xs text-muted-foreground">Your wallet is not affected. Check your connection and try again.</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true);
            try { await refresh(); } finally { setRetrying(false); }
          }}
        >
          {retrying ? <Loader2 className="w-4 h-4 animate-spin" /> : "Try again"}
        </Button>
      </div>
    );
  }

  if (checking) {
    if (!showWhenReady) return null;
    return (
      <div className={`bg-card border border-border rounded-xl p-5 flex items-center gap-2 text-sm text-muted-foreground ${className}`}>
        <Loader2 className="w-4 h-4 animate-spin" /> Checking your wallet...
      </div>
    );
  }

  if (!needsSetup) {
    if (!showWhenReady || !address) return null;
    return (
      <div className={`bg-card border border-border rounded-xl p-5 ${className}`}>
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">Your payment wallet is ready</p>
            <p className="text-xs text-muted-foreground font-mono truncate">{address}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={`bg-card border border-primary/40 rounded-xl p-5 space-y-4 ${className}`}>
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
          <div>
            <p className="text-sm font-medium text-foreground">Finish setting up your payment wallet</p>
            <p className="text-xs text-muted-foreground">
              {reason ?? "You need a wallet before you can pay into escrow. Sign in with Google once more to finish it."}
            </p>
          </div>
        </div>

        <ol className="grid gap-2 text-xs">
          <Step number="01" text="Account verified" done />
          <Step number="02" text="Create your secure wallet" />
          <Step number="03" text="Pay and get paid in USDC" />
        </ol>

        <Button onClick={continueWithGoogle} disabled={leaving} className="w-full font-semibold">
          {leaving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Continue with Google"}
        </Button>
        <p className="text-[11px] text-muted-foreground text-center">
          You will sign in with Google again. If you already have a Monast wallet, it is reconnected; otherwise it is created now.
        </p>
      </div>
    </>
  );
};

const Step = ({ number, text, done }: { number: string; text: string; done?: boolean }) => (
  <li className="flex items-center gap-3 rounded-lg border border-border bg-background/40 px-3 py-2">
    <span className="text-[10px] text-muted-foreground">{number}</span>
    <span
      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
        done ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
      }`}
    >
      {done ? <Check className="w-3 h-3" /> : <span className="w-1.5 h-1.5 rounded-full bg-current" />}
    </span>
    <span className="text-foreground/90">{text}</span>
  </li>
);
