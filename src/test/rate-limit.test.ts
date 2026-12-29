import { describe, it, expect } from "vitest";
import {
  checkUserRateLimit,
  checkBucketRateLimit,
  checkGlobalBreaker,
} from "../../supabase/functions/_shared/user-rate-limit.ts";

/** Stands in for the atomic rate_limit_hit database function. */
function stubAdmin(startAt = 0, fail = false) {
  const calls: Array<{ fn: string; bucket: string }> = [];
  let count = startAt;
  return {
    calls,
    rpc(fn: string, args: { _bucket: string }) {
      calls.push({ fn, bucket: args._bucket });
      if (fail) return { data: null, error: new Error("db down") };
      count += 1;
      return { data: count, error: null };
    },
  };
}

describe("per-user rate limit", () => {
  it("counts each call in one atomic database step", async () => {
    const a = stubAdmin(5);
    const r = await checkUserRateLimit(a, "u1", "escrow-confirm-funded");
    expect(r.ok).toBe(true);
    expect(r.limit).toBe(20);
    expect(r.used).toBe(6);
    expect(a.calls).toEqual([{ fn: "rate_limit_hit", bucket: "user:u1:escrow-confirm-funded" }]);
  });
  it("allows the 20th call and blocks the 21st", async () => {
    expect((await checkUserRateLimit(stubAdmin(19), "u1", "escrow-confirm-funded")).ok).toBe(true);
    const r = await checkUserRateLimit(stubAdmin(20), "u1", "escrow-confirm-funded");
    expect(r.ok).toBe(false);
    expect(r.retryAfterSeconds).toBe(60);
  });
  it("uses a tighter ceiling for withdrawals", async () => {
    const r = await checkUserRateLimit(stubAdmin(5), "0xabc", "treasury-withdraw");
    expect(r.ok).toBe(false);
    expect(r.limit).toBe(5);
  });
  it("fails open when the limiter itself is broken", async () => {
    const r = await checkUserRateLimit(stubAdmin(0, true), "u1", "escrow-create");
    expect(r.ok).toBe(true);
  });
});

describe("sign-in limiter", () => {
  it("fails closed when asked to and the limiter is broken", async () => {
    const r = await checkBucketRateLimit(stubAdmin(0, true), "ip:1.2.3.4:x", "x", 20, { failClosed: true });
    expect(r.ok).toBe(false);
    expect(r.unavailable).toBe(true);
  });
  it("global breaker allows 300 a minute, blocks the 301st and fails closed", async () => {
    expect((await checkGlobalBreaker(stubAdmin(299), "circle-social-complete", 300)).ok).toBe(true);
    expect((await checkGlobalBreaker(stubAdmin(300), "circle-social-complete", 300)).ok).toBe(false);
    expect((await checkGlobalBreaker(stubAdmin(0, true), "circle-social-complete", 300)).ok).toBe(false);
  });
});
