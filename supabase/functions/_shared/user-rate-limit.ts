// Per-user rate limiting for money-adjacent endpoints.
//
// Counts calls in the rate_limit_counters table through the atomic
// rate_limit_hit database function. Human
// endpoints previously had no ceiling at all: a client retry loop on
// escrow-confirm-funded meant unbounded live RPC calls to the Arc node.

export interface RateLimitResult {
  ok: boolean;
  used: number;
  limit: number;
  retryAfterSeconds: number;
  /** True when the limiter could not be reached and the call was refused. */
  unavailable?: boolean;
}

const WINDOW_MS = 60_000;

/** Per-minute ceilings. Generous enough that real usage never notices. */
export const USER_LIMITS: Record<string, number> = {
  "escrow-confirm-funded": 20,
  "escrow-create": 20,
  "escrow-release": 10,
  "escrow-refund": 10,
  "escrow-dispute": 10,
  "escrow-cancel": 10,
  "treasury-withdraw": 5,
  "ad-listing-fee": 20,
  "record-payment": 20,
  "promote-checkout": 20,
  "circle-transfer": 20,
  // Read-only wallet calls (balance, activity, transfer status polling).
  "circle-transfer-read": 180,
  // Money leaving the platform: deliberately tight.
  "circle-withdraw": 5,

};
const DEFAULT_LIMIT = 20;

/**
 * Counts this call in the current one-minute window with ONE atomic database
 * step (rate_limit_hit upserts a counter row and returns the new count), so
 * concurrent calls cannot both slip under the ceiling.
 * Returns null when the limiter itself is unavailable.
 */
async function hit(admin: any, bucket: string): Promise<number | null> {
  try {
    const { data, error } = await admin.rpc("rate_limit_hit", { _bucket: bucket });
    if (error) throw error;
    const n = Number(data);
    if (!Number.isFinite(n)) throw new Error("bad limiter response");
    return n;
  } catch (e) {
    console.error("rate limiter unavailable", (e as Error).message);
    return null;
  }
}

function decide(
  used: number | null,
  limit: number,
  failClosed: boolean,
  log: Record<string, unknown>,
): RateLimitResult {
  if (used === null) {
    return failClosed
      ? { ok: false, used: 0, limit, retryAfterSeconds: 30, unavailable: true }
      : { ok: true, used: 0, limit, retryAfterSeconds: 0 };
  }
  if (used > limit) {
    console.warn("RATE_LIMITED", JSON.stringify({ ...log, used, limit }));
    return { ok: false, used, limit, retryAfterSeconds: 60 };
  }
  return { ok: true, used, limit, retryAfterSeconds: 0 };
}

/**
 * Per-user ceiling. Fails open on an infrastructure error: a limiter outage
 * must not take the marketplace's payment paths down with it.
 */
export async function checkUserRateLimit(
  admin: any,
  userId: string,
  endpoint: string,
): Promise<RateLimitResult> {
  const limit = USER_LIMITS[endpoint] ?? DEFAULT_LIMIT;
  const used = await hit(admin, `user:${userId}:${endpoint}`);
  return decide(used, limit, false, { userId, endpoint });
}

/** Ready-made 429 body for a blocked call. */
export function rateLimitBody(r: RateLimitResult) {
  return {
    error: "Too many requests. Please wait a moment and try again.",
    limit: r.limit,
    window_seconds: 60,
    retry_after_seconds: r.retryAfterSeconds,
  };
}

/**
 * Same one-minute window for callers that have no account yet (sign-in),
 * keyed by an arbitrary bucket such as a client IP or device id.
 * Pass failClosed for endpoints that must refuse when the limiter is down.
 */
export async function checkBucketRateLimit(
  admin: any,
  bucket: string,
  endpoint: string,
  limit: number,
  opts: { failClosed?: boolean } = {},
): Promise<RateLimitResult> {
  const used = await hit(admin, bucket);
  return decide(used, limit, opts.failClosed === true, { endpoint });
}

/** One shared ceiling for everyone calling an endpoint. Always fails closed. */
export async function checkGlobalBreaker(
  admin: any,
  endpoint: string,
  limit: number,
): Promise<RateLimitResult> {
  const used = await hit(admin, `global:${endpoint}`);
  return decide(used, limit, true, { endpoint, scope: "global" });
}
