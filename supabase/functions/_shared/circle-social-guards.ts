// Pure checks for Google (Circle Social Login) sign-in, kept apart from the
// handler so they can be tested without Circle or the database.

export const SOCIAL_IP_LIMIT_PER_MINUTE = 20;
export const SOCIAL_DEVICE_LIMIT_PER_MINUTE = 5;

/** Circle device ids are UUIDs; anything else is not a real browser session. */
export function isValidDeviceId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64 &&
    /^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/.test(value)
  );
}

/**
 * The caller's address. Prefers the headers set by the platform edge
 * (cf-connecting-ip, then x-real-ip). x-forwarded-for is the last resort and
 * only its LAST entry is used: earlier entries are supplied by the caller and
 * can be forged to dodge the per-address limit.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  const pick = (v: string | null) => (v ?? "").trim().slice(0, 64);
  const cf = pick(headers.get("cf-connecting-ip"));
  if (cf) return cf;
  const real = pick(headers.get("x-real-ip"));
  if (real) return real;
  const parts = (headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return pick(parts[parts.length - 1] ?? "") || "unknown";
}

export interface CircleWallet {
  id: string;
  address: string;
  blockchain: string;
  state: string;
}

/** Keep only the fields the app stores; never pass provider bodies along. */
export function slimWallets(wallets: unknown): CircleWallet[] {
  if (!Array.isArray(wallets)) return [];
  return wallets
    .filter((w) => w && typeof w.id === "string" && typeof w.address === "string")
    .map((w) => ({
      id: String(w.id),
      address: String(w.address),
      blockchain: String(w.blockchain ?? ""),
      state: String(w.state ?? ""),
    }));
}

/** The wallet a profile may point at: on the active Arc network and LIVE. */
export function pickActiveWallet(wallets: CircleWallet[], activeBlockchain: string): CircleWallet | null {
  return (
    wallets.find(
      (w) => w.blockchain.toUpperCase() === activeBlockchain.toUpperCase() && w.state.toUpperCase() === "LIVE",
    ) ?? null
  );
}
