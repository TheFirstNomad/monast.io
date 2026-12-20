/**
 * Which sign-in paths the /auth screen shows, and when Circle's Google login
 * machinery has to be running.
 *
 * - No `method`: both paths.
 * - `method=google`: Google only.
 * - `method=wallet`: wallet only.
 *
 * Circle's Google machinery (and its device token request) starts on load only
 * while a Google login is pending, meaning the browser just came back from
 * Google and the callback that finishes that login must be registered. In every
 * other case it starts when the person presses "Continue with Google", so a
 * visit to the sign-in page makes no Circle request.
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
  startCircle: googleLoginPending,
});
