import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_POLL_MS,
  BALANCE_POLL_MS,
  ESCROW_POLL_MS,
  pollInterval,
  WALLET_STALE_MS,
} from "@/lib/wallet/polling";

describe("wallet polling", () => {
  it("is slow enough for many open tabs", () => {
    expect(BALANCE_POLL_MS).toBeGreaterThanOrEqual(15_000);
    expect(ACTIVITY_POLL_MS).toBeGreaterThanOrEqual(BALANCE_POLL_MS);
    expect(ESCROW_POLL_MS).toBeGreaterThanOrEqual(15_000);
    expect(WALLET_STALE_MS).toBeGreaterThan(0);
  });

  it("stops in a hidden tab and adds a small offset in a visible one", () => {
    expect(pollInterval(false, BALANCE_POLL_MS)).toBe(false);
    const v = pollInterval(true, BALANCE_POLL_MS) as number;
    expect(v).toBeGreaterThanOrEqual(BALANCE_POLL_MS);
    expect(v).toBeLessThan(BALANCE_POLL_MS + 3_000);
  });

  it("the wallet screens use the shared intervals, not hard-coded ones", () => {
    for (const file of ["src/pages/Wallet.tsx", "src/components/wallet/FundEscrowCard.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("pollInterval(");
      expect(src).not.toMatch(/refetchInterval:\s*(\d|tabVisible\s*\?)/);
    }
  });
});
