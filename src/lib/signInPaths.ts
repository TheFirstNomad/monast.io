/**
 * Which sign-in paths the /auth screen shows, and when Circle's Google login
 * machinery has to be running.
 *
 * - No `method`: both paths, Circle starts on load (unchanged behaviour).
 * - `method=google`: Google only.
 * - `method=wallet`: wallet only, and Circle is NOT started - unless a Google
 *   login is still pending (the browser just came back from Google), because the
 *   callback that finishes that login must stay registered.
 */
export type SignInMethod = "google" | "wallet" | null;

export const parseSignInMethod = (value: string | null | undefined): SignInMethod =>
  value === "google" || value === "wallet" ? value : null;

export interface SignInPaths {
  showGoogle: boolean;
  showWallet: boolean;
  startCircle: boolean;
}

export const signInPaths = (method: SignInMethod, googleLoginPending: boolean): SignInPaths => ({
  showGoogle: method !== "wallet" || googleLoginPending,
  showWallet: method !== "google",
  startCircle: method !== "wallet" || googleLoginPending,
});
