import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("Google wallet recovery", () => {
  const card = readFileSync("src/components/wallet/CircleOnboardingCard.tsx", "utf8");
  const auth = readFileSync("src/pages/Auth.tsx", "utf8");

  it("sends a Google user without a wallet back through Google, not the PIN dialog", () => {
    expect(card.includes("/auth?method=google")).toBe(true);
    expect(card.includes("signOut")).toBe(true);
    expect(card.includes("WalletSetupDialog")).toBe(false);
  });

  it("keeps the sign-in finishing flag respected on /auth", () => {
    expect(auth.includes("monast.circleSocial")).toBe(true);
    expect(auth.includes('"pending"')).toBe(true);
    expect(auth.includes("/dashboard")).toBe(true);
  });

  it("does not offer wallet recovery to self-custody users", () => {
    expect(card.includes("if (selfCustody) return null;")).toBe(true);
  });
});
