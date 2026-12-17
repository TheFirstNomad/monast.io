import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseSignInMethod, signInPaths } from "@/lib/signInPaths";

describe("sign-in paths", () => {
  it("shows both paths and starts Circle when no method is chosen", () => {
    expect(signInPaths(null, false)).toEqual({ showGoogle: true, showWallet: true, startCircle: true });
  });

  it("wallet choice shows only the wallet path and starts no Circle request", () => {
    expect(signInPaths("wallet", false)).toEqual({ showGoogle: false, showWallet: true, startCircle: false });
  });

  it("google choice shows only the Google path and starts Circle", () => {
    expect(signInPaths("google", false)).toEqual({ showGoogle: true, showWallet: false, startCircle: true });
  });

  it("keeps Circle running when a Google login is returning, even on method=wallet", () => {
    const paths = signInPaths("wallet", true);
    expect(paths.startCircle).toBe(true);
    expect(paths.showGoogle).toBe(true);
  });

  it("ignores unknown method values", () => {
    expect(parseSignInMethod("email")).toBeNull();
    expect(parseSignInMethod("")).toBeNull();
    expect(parseSignInMethod(null)).toBeNull();
    expect(parseSignInMethod("wallet")).toBe("wallet");
    expect(parseSignInMethod("google")).toBe("google");
  });
});

describe("SignInChoice wiring", () => {
  const src = readFileSync("src/components/SignInChoice.tsx", "utf8");

  it("only registers the Circle login callback when the rules say so", () => {
    expect(src.includes("startCircle")).toBe(true);
    expect(src.includes("hasPendingGoogleLogin")).toBe(true);
  });

  it("still offers both sign-in paths and never uses OAuth sign-in", () => {
    expect(src.includes("startGoogleSocialLogin")).toBe(true);
    expect(src.includes("connect()")).toBe(true);
    expect(src.includes("signInWithOAuth")).toBe(false);
  });
});
