// Wallet sign-in must not take over accounts that sign in another way, and a
// payment older than the thing it pays for must be rejected.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

const read = (rel: string) =>
  readFileSync(path.resolve(__dirname, `../../supabase/functions/${rel}`), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("siwe-verify", () => {
  const src = read("siwe-verify/index.ts");

  it("does not accept localhost or 127.0.0.1 as a sign-in host", () => {
    const hosts = src.slice(src.indexOf("ALLOWED_HOSTS = new Set("), src.indexOf("]);"));
    expect(hosts).toContain('"monast.io"');
    expect(hosts).not.toMatch(/localhost|127\.0\.0\.1/);
  });

  it("never sets or resets a password and never scans the user list", () => {
    expect(src).not.toMatch(/updateUserById|listUsers|signInWithPassword|password/);
    expect(src).not.toContain("monast-secure-swap");
  });
  it("opens every session with a one-time link bound to the wallet's account", () => {
    const magic = src.indexOf('type: "magiclink"');
    const otp = src.indexOf("auth.verifyOtp(");
    expect(src.indexOf("auth.admin.createUser(")).toBeGreaterThan(-1);
    expect(src).toMatch(/createErr && !isAlreadyExists\(createErr\)/);
    expect(magic).toBeGreaterThan(-1);
    expect(otp).toBeGreaterThan(magic);
    expect(src).toMatch(/userId && linkUserId !== userId/);
  });
  it("returns a generic error to the browser", () => {
    expect(src).not.toMatch(/error: \(e as Error\)\.message/);
    expect(src).toContain("Wallet sign-in failed. Please try again.");
  });
});

describe("payment age limit", () => {
  it("tx-verify rejects a transfer mined before notBeforeMs", () => {
    const src = read("_shared/tx-verify.ts");
    expect(src).toMatch(/notBeforeMs\?: number/);
    expect(src).toContain("eth_getBlockByNumber");
    expect(src).toMatch(/blockMs < args\.notBeforeMs/);
    // The age check runs before any transfer is accepted.
    expect(src.indexOf("blockMs < args.notBeforeMs")).toBeLessThan(src.indexOf("ok: true"));
  });

  const cases: [string, RegExp][] = [
    ["ad-listing-fee/index.ts", /notBeforeMs: new Date\(ad\.created_at\)\.getTime\(\)/],
    ["escrow-confirm-funded/index.ts", /notBeforeMs: new Date\(esc\.created_at\)\.getTime\(\)/],
    ["_shared/agent-escrow.ts", /notBeforeMs: new Date\(esc\.created_at\)\.getTime\(\)/],
    ["pro-activate/index.ts", /notBeforeMs: Date\.now\(\) - 60 \* 60 \* 1000/],
    ["promote-checkout/index.ts", /notBeforeMs: Date\.now\(\) - 60 \* 60 \* 1000/],
  ];
  for (const [file, re] of cases) {
    it(`${file} passes the right time limit`, () => {
      expect(read(file)).toMatch(re);
    });
  }

  it("the listing fee reads the listing's creation time", () => {
    expect(read("ad-listing-fee/index.ts")).toMatch(/\.select\("[^"]*created_at[^"]*"\)/);
  });
});

describe("one chain only", () => {
  it("fee checks ignore a chain sent by the browser or an agent", () => {
    for (const f of ["ad-listing-fee/index.ts", "promote-checkout/index.ts", "pro-activate/index.ts", "_shared/agent-escrow.ts"]) {
      const src = read(f);
      expect(src, f).toMatch(/const chainId = defaultArcChainId\(\);/);
      expect(src, f).not.toMatch(/body\??\.chain_id|args\.chainId/);
    }
  });
  it("tx-verify accepts only the default chain", () => {
    expect(read("_shared/tx-verify.ts")).toMatch(/if \(chainId !== defaultArcChainId\(\)\) return null;/);
  });
});

describe("agent limits", () => {
  it("refuses a sixth active agent and only marks on-sale listings sold", () => {
    const issue = read("agent-key-issue/index.ts");
    expect(issue).toContain("MAX_ACTIVE_AGENTS = 5");
    expect(issue).toMatch(/>= MAX_ACTIVE_AGENTS/);
    expect(read("_shared/agent-escrow.ts")).toMatch(/status: "sold"[\s\S]{0,120}\.in\("status", \["active", "reserved"\]\)/);
  });
  it("counts a released escrow's payment once", () => {
    const src = read("_shared/agent-escrow.ts");
    expect(src).toMatch(/e\.status === "released" && e\.deposit_tx_hash/);
    expect(src).toMatch(/releasedHashes\.has\(String\(p\.tx_hash\)\.toLowerCase\(\)\)/);
    expect(src).toContain("sum(ownPays) + sum(escs)");
  });
});
