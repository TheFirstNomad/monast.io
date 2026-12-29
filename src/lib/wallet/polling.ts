/**
 * How often the wallet screens ask the backend for fresh numbers.
 *
 * Every open Wallet tab makes these calls, and each one reaches Circle or the
 * Arc RPC. At a few hundred open tabs a 5 second interval is the first thing
 * to hit provider rate limits, so the intervals are slow, paused in hidden
 * tabs, and offset by a small random amount so tabs do not all fire together.
 * Actions (a payment, a release, the Refresh button) still refetch at once.
 */
export const BALANCE_POLL_MS = 20_000;
export const ACTIVITY_POLL_MS = 30_000;
export const ESCROW_POLL_MS = 20_000;
/** A refetch on window focus only happens when the data is older than this. */
export const WALLET_STALE_MS = 10_000;

/** Chosen once per page load: 0 to 3 seconds. */
const JITTER_MS = Math.floor(Math.random() * 3_000);

/** The value for react-query's refetchInterval: false while the tab is hidden. */
export function pollInterval(visible: boolean, baseMs: number): number | false {
  return visible ? baseMs + JITTER_MS : false;
}
