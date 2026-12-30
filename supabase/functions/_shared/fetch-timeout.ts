// Shared outbound fetch: every call to a provider or an RPC node is bounded
// by a timeout, retried once on a network error or a 5xx, and a timeout
// surfaces as a retryable 503 instead of hanging the request.

export const UPSTREAM_TIMEOUT_MS = 8000;
export const RETRYABLE_MESSAGE = "The network is busy. Please try again in a moment.";

export class UpstreamTimeout extends Error {
  retryable = true;
  constructor(what: string) {
    super(`${what} timed out after ${UPSTREAM_TIMEOUT_MS}ms`);
    this.name = "UpstreamTimeout";
  }
}

function isTimeout(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** Host and path only: query strings can carry API keys. */
function label(input: string): string {
  try {
    const u = new URL(input);
    return `${u.host}${u.pathname}`;
  } catch {
    return "upstream";
  }
}

export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  opts: { timeoutMs?: number; retries?: number; fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
  const retries = opts.retries ?? 1;
  const doFetch = opts.fetchImpl ?? fetch;
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await doFetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status >= 500 && attempt < retries) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      return res;
    } catch (e) {
      if (isTimeout(e)) throw new UpstreamTimeout(label(input));
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("network error");
}

/** Tries each URL in order; moves on after a timeout, network error or 5xx. */
export async function fetchWithFallback(
  urls: string[],
  init: RequestInit = {},
  opts: { timeoutMs?: number; retries?: number; fetchImpl?: typeof fetch } = {},
): Promise<Response> {
  const list = urls.filter(Boolean);
  let lastError: unknown = null;
  let lastRes: Response | null = null;
  for (const url of list) {
    try {
      const res = await fetchWithTimeout(url, init, opts);
      if (res.status < 500) return res;
      lastRes = res;
    } catch (e) {
      lastError = e;
    }
  }
  if (lastError) throw lastError;
  if (lastRes) return lastRes;
  throw new Error("no upstream URL configured");
}
