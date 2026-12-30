import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import {
  fetchWithTimeout,
  fetchWithFallback,
  UpstreamTimeout,
  UPSTREAM_TIMEOUT_MS,
} from "../../supabase/functions/_shared/fetch-timeout.ts";
import { publicErrorBody, statusFromError } from "../../supabase/functions/_shared/http-error.ts";

const FN = "supabase/functions";
const res = (status: number) => new Response("{}", { status });

describe("shared fetch helper", () => {
  it("uses an 8-second timeout", () => {
    expect(UPSTREAM_TIMEOUT_MS).toBe(8000);
  });

  it("retries once on a 5xx and returns the second answer", async () => {
    const f = vi.fn().mockResolvedValueOnce(res(502)).mockResolvedValueOnce(res(200));
    const r = await fetchWithTimeout("https://x.test/a", {}, { fetchImpl: f as unknown as typeof fetch });
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("retries once on a network error, then gives up", async () => {
    const f = vi.fn().mockRejectedValue(new TypeError("connection reset"));
    await expect(
      fetchWithTimeout("https://x.test/a", {}, { fetchImpl: f as unknown as typeof fetch }),
    ).rejects.toThrow("connection reset");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 4xx", async () => {
    const f = vi.fn().mockResolvedValue(res(422));
    const r = await fetchWithTimeout("https://x.test/a", {}, { fetchImpl: f as unknown as typeof fetch });
    expect(r.status).toBe(422);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("turns a timeout into a retryable 503", async () => {
    const hang = ((_u: string, init?: RequestInit) =>
      new Promise((_r, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
    const err = await fetchWithTimeout("https://x.test/a?key=secret", {}, { fetchImpl: hang, timeoutMs: 20 }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(UpstreamTimeout);
    expect(statusFromError(err)).toBe(503);
    expect((err as Error).message).not.toContain("secret");
    expect(publicErrorBody(err, "test").retryable).toBe(true);
  });

  it("moves to the fallback RPC URL when the first one fails", async () => {
    const f = vi.fn(async (url: string) => {
      if (url.includes("primary")) throw new TypeError("down");
      return res(200);
    });
    const r = await fetchWithFallback(["https://primary.test", "https://backup.test"], {}, {
      fetchImpl: f as unknown as typeof fetch,
    });
    expect(r.status).toBe(200);
    expect(f.mock.calls.at(-1)?.[0]).toBe("https://backup.test");
  });

  it("is used for RPC and Circle calls, with the fallback RPC setting", () => {
    expect(readFileSync(`${FN}/_shared/tx-verify.ts`, "utf8")).toMatch(/fetchWithFallback\(\[chain\.rpc, chain\.rpcFallback\]/);
    expect(readFileSync(`${FN}/_shared/arc-chains.ts`, "utf8")).toContain("ARC_MAINNET_RPC_URL_FALLBACK");
    for (const p of ["_shared/circle-session.ts", "circle-social/index.ts"]) {
      const src = readFileSync(`${FN}/${p}`, "utf8");
      expect(src).toContain("fetchWithTimeout(`${CIRCLE_BASE}${path}`");
      expect(src).not.toMatch(/await fetch\(/);
    }
    const sync = readFileSync(`${FN}/escrow-contract-sync/index.ts`, "utf8");
    expect(sync).toContain("timeout: UPSTREAM_TIMEOUT_MS, retryCount: 1");
    expect(sync).toContain("arcMainnetRpcFallback()");
  });
});

describe("generic errors for the browser", () => {
  it("never echoes the error text", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = publicErrorBody(new Error('duplicate key value violates unique constraint "escrows_pkey"'), "t");
    expect(body.error).not.toMatch(/escrows_pkey|duplicate/);
    expect(publicErrorBody(new Error("boom at db.internal:5432"), "t").error).toBe(
      "Something went wrong. Please try again.",
    );
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("no targeted function sends a raw error message to the browser", () => {
    const dirs = readdirSync(FN).filter(
      (d) => /^(escrow-|admin-)/.test(d) || ["ad-listing-fee", "promote-checkout", "pro-activate"].includes(d),
    );
    expect(dirs.length).toBeGreaterThan(10);
    for (const d of dirs) {
      const src = readFileSync(`${FN}/${d}/index.ts`, "utf8");
      expect(src, d).not.toMatch(/json\(\s*\{\s*error:\s*(\(e as Error\)|\w*[Ee]rr(or)?|payout)\.(message|error)\b/);
    }
  });
});
