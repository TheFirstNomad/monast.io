// Google sign-in hardening: device ids, rate limits, wallet choice, the
// wallet-setup refusal for Google accounts, and roles granted by account ID.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import {
  clientIp,
  isValidDeviceId,
  pickActiveWallet,
  slimWallets,
  SOCIAL_DEVICE_LIMIT_PER_MINUTE,
  SOCIAL_IP_LIMIT_PER_MINUTE,
} from "../../supabase/functions/_shared/circle-social-guards";
import { checkBucketRateLimit } from "../../supabase/functions/_shared/user-rate-limit";

const read = (rel: string) => readFileSync(path.resolve(__dirname, `../../supabase/functions/${rel}`), "utf8");

describe("device id", () => {
  it("accepts a UUID", () => {
    expect(isValidDeviceId("3f2504e0-4f89-41d3-9a0c-0305e82c3301")).toBe(true);
  });
  it("rejects empty, non-UUID and over-long values", () => {
    expect(isValidDeviceId("")).toBe(false);
    expect(isValidDeviceId("not-a-device")).toBe(false);
    expect(isValidDeviceId("3f2504e0-4f89-41d3-9a0c-0305e82c3301".repeat(2))).toBe(false);
    expect(isValidDeviceId(undefined)).toBe(false);
  });
});

describe("sign-in rate limits", () => {
  it("allows 20 a minute per IP and 5 a minute per device", () => {
    expect(SOCIAL_IP_LIMIT_PER_MINUTE).toBe(20);
    expect(SOCIAL_DEVICE_LIMIT_PER_MINUTE).toBe(5);
  });
  it("trusts the platform headers first and never the first x-forwarded-for entry", () => {
    const xff = "203.0.113.7, 10.0.0.1";
    expect(clientIp(new Headers({ "x-forwarded-for": xff }))).toBe("10.0.0.1");
    expect(clientIp(new Headers({ "x-forwarded-for": xff, "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(
      clientIp(new Headers({ "x-forwarded-for": xff, "x-real-ip": "198.51.100.2", "cf-connecting-ip": "192.0.2.9" })),
    ).toBe("192.0.2.9");
    expect(clientIp(new Headers())).toBe("unknown");
  });
  it("blocks the call after the limit", async () => {
    let stored = 0;
    const admin = { rpc: async () => ({ data: (stored += 1), error: null }) };
    for (let i = 0; i < 5; i += 1) {
      expect((await checkBucketRateLimit(admin, "device:x", "circle-social-complete", 5)).ok).toBe(true);
    }
    const sixth = await checkBucketRateLimit(admin, "device:x", "circle-social-complete", 5);
    expect(sixth.ok).toBe(false);
  });
  it("circle-social limits deviceToken and complete, with a 300-a-minute ceiling for everyone, and refuses when the limiter is down", () => {
    const src = read("circle-social/index.ts");
    expect(src).toContain('"deviceToken",');
    expect(src).toContain('socialRateLimit(admin, req, "complete", sessionDeviceId)');
    expect(src).toContain("SOCIAL_GLOBAL_LIMIT_PER_MINUTE = 300");
    expect(src).toContain('new Set(["deviceToken", "complete"])');
    expect(src.match(/failClosed: true/g)?.length).toBe(2);
    expect(src).toMatch(/r\.unavailable \? 503 : 429/);
  });
});

describe("wallet choice", () => {
  const wallets = slimWallets([
    { id: "w1", address: "0x01", blockchain: "ARC-TESTNET", state: "LIVE", extra: "dropped" },
    { id: "w2", address: "0x02", blockchain: "ARC", state: "FROZEN" },
    { id: "w3", address: "0x03", blockchain: "ARC", state: "LIVE" },
  ]);
  it("picks the LIVE wallet on the active Arc blockchain, not the first one", () => {
    expect(pickActiveWallet(wallets, "ARC")?.id).toBe("w3");
  });
  it("returns nothing when no wallet is LIVE on the active blockchain", () => {
    expect(pickActiveWallet(wallets.slice(0, 2), "ARC")).toBeNull();
  });
  it("keeps only id, address, blockchain and state", () => {
    expect(Object.keys(wallets[0] ?? {}).sort()).toEqual(["address", "blockchain", "id", "state"]);
  });
});

describe("circle-social source", () => {
  const src = read("circle-social/index.ts");
  it("never logs or returns Circle response bodies", () => {
    expect(src).not.toMatch(/JSON\.stringify\(body\)\}`/);
    expect(src).not.toMatch(/error: \(err as Error\)\.message/);
    expect(src).toContain("console.error(`Circle ${path} ${res.status} code ${code}`)");
  });
  it("treats a failed wallet lookup as a retryable 502", () => {
    expect(src).not.toMatch(/catch\(\(\) => \(\{ data: \{ wallets: \[\] \} \}\)\)/);
    expect(src).toContain('code: "wallet_lookup_failed"');
    expect(src).toMatch(/retryable: true,\s*\},\s*502/);
  });
  it("labels previous wallets without a test network chain id", () => {
    expect(src).toContain('label: "Previous wallet",');
    expect(src).not.toContain("5042002");
  });
  it("marks new accounts as email_unverified and saves the token expiry on first save", () => {
    expect(src).toContain("user_metadata: { email_unverified: true }");
    const save = src.slice(src.indexOf('from("circle_sessions").upsert('));
    expect(save.slice(0, 500)).toContain("user_token_expires_at");
  });
});

describe("wallet setup for Google accounts", () => {
  it("returns 409 use_google before any Circle call", () => {
    const src = read("circle-provision-wallet/index.ts");
    const refusal = src.indexOf('code: "use_google", error: "Sign in with Google again to finish your wallet" }, 409');
    expect(refusal).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(src.indexOf('await circle("/users"'));
  });
});

describe("wallet session refresh", () => {
  it("claims the row by updated_at before calling Circle and retries once", () => {
    const src = read("_shared/circle-session.ts");
    const claim = src.indexOf('.eq("updated_at", session.updated_at)');
    expect(claim).toBeGreaterThan(-1);
    expect(claim).toBeLessThan(src.indexOf('circle("/users/token/refresh"'));
    expect(src).toContain("attempt < 2");
  });
});

describe("admin roles", () => {
  it("requires user_id and never looks an account up by email", () => {
    const src = read("admin-roles/index.ts");
    expect(src).toContain('return json({ error: "user_id is required" }, 400)');
    expect(src).not.toContain("listUsers");
    expect(src).not.toContain("body.email");
  });
});
