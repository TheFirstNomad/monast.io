import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";

// Live paths: self-custody wallet sign-in and email + Circle wallet sign-in,
// both leading to listing -> escrow. The swap surface was removed outright, so
// nothing on disk may reference it again.
const read = (p: string) => readFileSync(p, "utf8");

const LIVE_FILES = [
  "src/routes/__root.tsx",
  "src/components/AppProviders.tsx",
  "src/components/Navbar.tsx",
  "src/components/Layout.tsx",
  "src/components/SignInChoice.tsx",
  "src/components/EscrowButton.tsx",
  "src/pages/Auth.tsx",
  "src/pages/EscrowDetail.tsx",
];

const PARKED = ["SwapPanel", "SwapDialog", "pages/Swap", "swapTokens"];


describe("parked features stay unreachable", () => {
  it("no live file imports a parked component", () => {
    for (const file of LIVE_FILES) {
      const src = read(file);
      for (const name of PARKED) {
        expect(src.includes(name), `${file} still references ${name}`).toBe(false);
      }
    }
  });

  it("has no /swap route or link", () => {
    for (const file of LIVE_FILES) {
      expect(read(file).includes("/swap"), `${file} still links to /swap`).toBe(false);
    }
    // Each page is a file under src/routes, so a swap page would be a file here.
    expect(existsSync("src/routes/swap.tsx")).toBe(false);
    expect(existsSync("src/routes/swap")).toBe(false);
  });

  it("sign-in offers both wallet and Circle Google paths", () => {
    const src = read("src/components/SignInChoice.tsx");
    expect(src.includes("startGoogleSocialLogin")).toBe(true);
    expect(src.includes("connect()")).toBe(true);
    // Lovable/Supabase Google OAuth is no longer used on the email path.
    expect(src.includes("signInWithOAuth")).toBe(false);
  });


  it("signed-in users never start the PIN wallet provisioner from /auth", () => {
    const src = read("src/pages/Auth.tsx");
    expect(src.includes("circle-provision-wallet")).toBe(false);
    expect(src.includes("WalletSetupDialog")).toBe(false);
  });
});

