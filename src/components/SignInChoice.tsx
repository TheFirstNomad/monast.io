import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "@/lib/router-compat";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Wallet, ShieldCheck, Coins, Loader2 } from "lucide-react";
import { useWallet } from "@/hooks/useWallet";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import {
  getLastDeviceId,
  hasPendingGoogleLogin,
  initGoogleSocialLogin,
  runCircleChallenge,
  startGoogleSocialLogin,
} from "@/lib/circle/client";
import { parseSignInMethod, signInPaths } from "@/lib/signInPaths";
import { useAppKitState } from "@reown/appkit/react";
import { toast } from "@/hooks/use-toast";

/**
 * Edge function failures arrive as a generic "non-2xx status code" message.
 * The real reason lives in the response body, so read it when available.
 */
const readFunctionError = async (err: unknown): Promise<string> => {
  const ctx = (err as { context?: Response }).context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = await ctx.clone().json();
      if (body?.error) return String(body.error);
    } catch {
      /* fall through to the generic message */
    }
  }
  return (err as Error).message ?? "Sign-in failed";
};

/**
 * Two ways in:
 *  - Self-custody: connect a wallet and sign the message (no password, no email).
 *  - Google via Circle Social Login: Circle owns the Google flow and mints the
 *    userToken, then a non-custodial SCA wallet on Arc is created. A Supabase
 *    session for the real Google email is minted server-side afterwards.
 */
export const SignInChoice = ({ onDone }: { onDone?: () => void }) => {
  const { connect, connecting, address } = useWallet();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedMethod = parseSignInMethod(searchParams.get("method"));
  // Read once: a Google login that is returning from Google must keep its
  // callback registered even when the page was opened as method=wallet.
  const [googlePending] = useState(() => hasPendingGoogleLogin());
  const { showGoogle, showWallet, startCircle } = signInPaths(requestedMethod, googlePending);
  const { open: walletModalOpen } = useAppKitState();
  const [googleLoading, setGoogleLoading] = useState(false);
  const handling = useRef(false);

  // `connect()` only opens the wallet modal; the session appears later, once
  // the user picks a wallet and signs. Wait for that before moving on.
  useEffect(() => {
    if (user) onDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const connectSelfCustody = async () => {
    await connect();
  };

  // Turns a finished Circle social login into: Arc wallet + Supabase session.
  const finishSocialLogin = useCallback(
    async (
      error: { message: string } | undefined,
      result:
        | {
            userToken: string;
            encryptionKey: string;
            refreshToken?: string;
            oAuthInfo?: { socialUserInfo?: { email?: string } };
          }
        | undefined,
    ) => {
      if (handling.current) return;
      if (error) {
        setGoogleLoading(false);
        toast({
          title: "Could not sign you in",
          description: error.message,
          variant: "destructive",
        });
        return;
      }
      if (!result?.userToken) {
        // Cancelled at Google, or nothing pending on this page load.
        setGoogleLoading(false);
        handling.current = false;
        return;
      }
      handling.current = true;
      setGoogleLoading(true);

      try {
        const email = result.oAuthInfo?.socialUserInfo?.email;
        if (!email) throw new Error("Google did not share an email address.");

        const { data, error: fnErr } = await supabase.functions.invoke("circle-social", {
          body: {
            action: "complete",
            userToken: result.userToken,
            email,
            // Lets the server mint a fresh wallet session later so paying does
            // not need another Google round-trip. Circle's refresh call needs
            // the userToken and the deviceId the login was minted with.
            refreshToken: result.refreshToken,
            deviceId: getLastDeviceId(),
          },
        });
        if (fnErr) throw new Error(await readFunctionError(fnErr));
        if (!data || data.error) throw new Error(data?.error ?? "Sign-in failed");

        // Prevent /auth from starting the legacy email-wallet provisioner while
        // this first-time Circle Social Login is still finishing its challenge.
        sessionStorage.setItem("monast.circleSocial", "pending");

        // Sign into Lovable Cloud with the real Google email. For token-hash
        // verification the auth API requires exactly token_hash + type.
        const { error: sessErr } = await supabase.auth.verifyOtp({
          token_hash: data.tokenHash,
          type: "email",
        });
        if (sessErr) throw new Error(sessErr.message);

        // A brand new Circle user's wallet still needs to finish initializing -
        // Circle's Social Login model has no PIN step, this just completes
        // wallet creation behind the scenes.
        if (data.status === "challenge" && data.challengeId) {
          await runCircleChallenge({
            userToken: result.userToken,
            encryptionKey: result.encryptionKey,
            challengeId: data.challengeId,
          });

          // Circle may take a moment to expose the newly initialized wallet.
          // Wait for the backend to see and persist it before declaring the
          // first-time onboarding complete.
          let walletReady = false;
          for (let attempt = 0; attempt < 12; attempt += 1) {
            if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
            const { data: syncData, error: syncErr } = await supabase.functions.invoke(
              "circle-social",
              { body: { action: "syncWallet", userToken: result.userToken } },
            );
            if (!syncErr && syncData?.status === "ready") {
              walletReady = true;
              break;
            }
          }
          if (!walletReady) {
            // The session already exists, so do not report a failed sign-in. The
            // account page re-reads the wallet from Circle and saves it.
            toast({
              title: "Wallet still being created",
              description: "Your Arc wallet will appear in your account in a moment. You can keep browsing.",
            });
          }
        }

        // Tells /auth that the Circle wallet is already handled for this login.
        sessionStorage.setItem("monast.circleSocial", "1");
        toast({ title: "You're in", description: "Your Arc wallet is ready." });

        onDone?.();
      } catch (e) {
        handling.current = false;
        sessionStorage.removeItem("monast.circleSocial");
        toast({
          title: "Could not sign you in",
          description: (e as Error).message,
          variant: "destructive",
        });
      } finally {
        setGoogleLoading(false);
      }
    },
    [onDone],
  );

  // Register the Circle SDK login callback up front so the redirect back from
  // Google is picked up on load, not only when the button is pressed.
  // A person who explicitly chose a wallet never needs Circle's Google setup,
  // so no Circle request is made for them (unless a Google login is returning).
  useEffect(() => {
    if (user || !startCircle) return;
    initGoogleSocialLogin(finishSocialLogin as never).catch(() => {
      /* surfaced when the user actually presses the button */
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, startCircle]);

  const continueWithGoogle = async () => {
    setGoogleLoading(true);
    try {
      await initGoogleSocialLogin(finishSocialLogin as never);
      await startGoogleSocialLogin();
    } catch (e) {
      setGoogleLoading(false);
      toast({
        title: "Could not sign you in",
        description: (e as Error).message,
        variant: "destructive",
      });
    }
  };


  // Arriving from the header's explicit choice should not ask again: start the
  // chosen flow straight away, exactly once.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (user || autoStarted.current) return;
    if (requestedMethod !== "google" && requestedMethod !== "wallet") return;
    autoStarted.current = true;
    if (requestedMethod === "google") void continueWithGoogle();
    else void connectSelfCustody();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedMethod, user]);

  return (
    <div className="text-center">
      <h1 className="font-display text-4xl text-foreground mb-3">Your place at the desk.</h1>
      <p className="text-sm text-muted-foreground mb-8">
        {showGoogle && showWallet
          ? "Choose how you want to enter Monast."
          : showWallet
            ? "Connect your own wallet to enter Monast."
            : "Continue with your Google account."}
      </p>

      <div className="space-y-3">
        {showGoogle && (
          <Button onClick={continueWithGoogle} disabled={googleLoading} size="lg" variant="outline" className="w-full h-12 gap-3 font-semibold bg-card">
            {googleLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <GoogleMark />}
            {googleLoading ? "Signing you in..." : "Continue with Google"}
          </Button>
        )}
        {showWallet && (
          <Button
            onClick={connectSelfCustody}
            disabled={connecting || walletModalOpen}
            size="lg"
            variant="outline"
            className="w-full h-12 gap-3 font-semibold bg-card"
          >
            {connecting || walletModalOpen ? <Loader2 className="w-5 h-5 animate-spin" /> : <Wallet className="w-5 h-5 text-primary" />}
            {connecting
              ? (address ? "Confirm signature in your wallet..." : "Opening wallet...")
              : walletModalOpen
                ? "Choose a wallet..."
                : "Continue with wallet"}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground mt-4">
        {showGoogle && showWallet
          ? "Google creates a secure Circle wallet. Your own wallet remains fully self-custodied."
          : showWallet
            ? "Your own wallet stays fully self-custodied. You sign a message to prove it is yours."
            : "Google creates a secure Circle wallet for paying and getting paid in USDC."}
      </p>
      {requestedMethod && (
        <button
          type="button"
          className="mt-3 text-xs text-primary hover:underline"
          onClick={() => setSearchParams(requestedMethod === "wallet" ? { method: "google" } : { method: "wallet" }, { replace: true })}
        >
          {requestedMethod === "wallet" ? "Use Google instead" : "Use a wallet instead"}
        </button>
      )}

      <div className="mt-10 grid grid-cols-2 gap-3 text-left border-t border-border pt-8">
        {[
          { Icon: ShieldCheck, title: "No password, no seed phrase to hand over", body: "Your signature or your Google account is the login. Nothing to leak." },
          { Icon: Coins, title: "USDC on Arc", body: "Escrow holds the buyer's funds until the item is confirmed delivered." },
        ].map(({ Icon, title, body }) => (
          <div key={title} className="flex gap-3">
            <Icon className="w-4 h-4 text-primary mt-0.5 shrink-0" />
            <div>
              <div className="text-sm font-semibold text-foreground">{title}</div>
              <p className="text-xs text-muted-foreground leading-relaxed">{body}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const GoogleMark = ({ className = "w-5 h-5" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.2-2.2H12v4.2h6.6c-.1 1.1-.9 2.8-2.6 3.9l-.1.1 3.8 3c2.4-2.2 3.8-5.5 3.8-9z" />
    <path fill="#34A853" d="M12 24c3.5 0 6.4-1.2 8.5-3.1l-4-3.1c-1.1.8-2.6 1.3-4.5 1.3-3.4 0-6.3-2.2-7.3-5.3l-.1.1-4 3.1C2.6 21.3 7 24 12 24z" />
    <path fill="#FBBC05" d="M4.7 13.8c-.3-.8-.4-1.6-.4-2.5s.2-1.7.4-2.5V8.7l-4-3.1C.4 7.3 0 9.6 0 11.3s.4 4 1.1 5.7l3.6-3.2z" />
    <path fill="#EA4335" d="M12 4.7c2.4 0 4 1 4.9 1.9l3.6-3.5C18.4 1.2 15.5 0 12 0 7 0 2.6 2.7 1.1 6.7l3.6 2.8C5.7 6.9 8.6 4.7 12 4.7z" />
  </svg>
);

export const SignInChoiceDialog = ({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone?: () => void;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-md">
      <div className="pt-2">
        <SignInChoice
          onDone={() => {
            onOpenChange(false);
            onDone?.();
          }}
        />
      </div>
    </DialogContent>
  </Dialog>
);
