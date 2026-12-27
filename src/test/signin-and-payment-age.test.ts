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

  it("only resets the password of a wallet-only account", () => {
    const fetchUser = src.indexOf("auth.admin.getUserById(userId)");
    const compare = src.indexOf("existingEmail !== email");
    const magic = src.indexOf('type: "magiclink"');
    const otp = src.indexOf("auth.verifyOtp(");
    const reset = src.indexOf("updateUserById(userId, { password })");
    expect(fetchUser).toBeGreaterThan(-1);
    expect(compare).toBeGreaterThan(fetchUser);
    expect(magic).toBeGreaterThan(compare);
    expect(otp).toBeGreaterThan(magic);
    // The reset sits in the else branch, after the other-account path.
    expect(reset).toBeGreaterThan(otp);
    expect(src.match(/updateUserById\(/g)?.length).toBe(1);
    expect(src).toMatch(/link\?\.user\?\.id !== userId/);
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
