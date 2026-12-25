// Agent wallets must be proven, direct pay is retired, and treasury escrow
// paths refuse contract-settled listings and escrows.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { walletMatchesOwner } from "../../supabase/functions/_shared/agent-wallet";

const read = (rel: string) => readFileSync(path.resolve(__dirname, `../../supabase/functions/${rel}`), "utf8");

describe("agent wallet proof", () => {
  const owner = { wallet_address: "0xAbC0000000000000000000000000000000000001", circle_wallet_address: "0xdef0000000000000000000000000000000000002" };
  it("accepts the owner's sign-in wallet in any letter case", () => {
    expect(walletMatchesOwner("0xabc0000000000000000000000000000000000001", owner)).toBe(true);
  });
  it("accepts the owner's Circle wallet", () => {
    expect(walletMatchesOwner("0xDEF0000000000000000000000000000000000002", owner)).toBe(true);
  });
  it("rejects any other address, an empty one, and an owner without wallets", () => {
    expect(walletMatchesOwner("0x9990000000000000000000000000000000000003", owner)).toBe(false);
    expect(walletMatchesOwner("", owner)).toBe(false);
    expect(walletMatchesOwner("0xabc0000000000000000000000000000000000001", { wallet_address: null, circle_wallet_address: null })).toBe(false);
    expect(walletMatchesOwner("0xabc0000000000000000000000000000000000001", null)).toBe(false);
  });
  it("agent-api and mcp answer unproven agents with agent_wallet_not_verified", () => {
    for (const f of ["agent-api/index.ts", "mcp/index.ts"]) {
      const src = read(f);
      expect(src).toMatch(/isAgentWalletProven\(svc, agent\.owner_user_id, agent\.wallet_address\)/);
      expect(src).toContain("agent_wallet_not_verified");
    }
  });
  it("fundAgentEscrow no longer adds the agent's declared wallet to the senders", () => {
    expect(read("_shared/agent-escrow.ts")).not.toMatch(/senders\.push\(args\.agentWallet\)/);
  });
  it("agent-key-issue checks the wallet before saving the agent", () => {
    const src = read("agent-key-issue/index.ts");
    expect(src.indexOf("isAgentWalletProven(svc, userId, walletAddress)")).toBeGreaterThan(-1);
    expect(src.indexOf("isAgentWalletProven(svc, userId, walletAddress)")).toBeLessThan(src.indexOf('from("agents").insert('));
  });
});

describe("direct pay is retired", () => {
  it("record-payment answers 410 before doing anything else", () => {
    const src = read("record-payment/index.ts");
    expect(src.indexOf("}, 410)")).toBeGreaterThan(-1);
    expect(src.indexOf("}, 410)")).toBeLessThan(src.indexOf("auth.getUser()"));
  });
  it("the agent /payments endpoint answers 410 and verifies nothing", () => {
    const src = read("agent-api/index.ts");
    expect(src).toMatch(/route === "\/payments" && method === "POST"\) \{\s*status = 410;/);
    expect(src).not.toContain("recordAgentPayment");
  });
  it("submit_payment is off the MCP tool list and its instructions", () => {
    const src = read("mcp/index.ts");
    expect(src).not.toMatch(/name: "submit_payment"/);
    expect(src).not.toMatch(/instructions:.*submit_payment/);
    expect(src).toMatch(/case "submit_payment": \{[\s\S]{0,160}410 gone/);
    expect(src).not.toContain("recordAgentPayment");
  });
  it("both agent escrow entry points pass the daily spend cap", () => {
    for (const f of ["agent-api/index.ts", "mcp/index.ts"]) {
      expect(read(f)).toMatch(/createAgentEscrow\(svc, \{[\s\S]{0,260}maxSpendUsdcPerDay: Number\(agent\.max_spend_usdc_per_day\)/);
    }
    expect(read("_shared/agent-escrow.ts")).toMatch(/spent \+ amount > Number\(args\.maxSpendUsdcPerDay\)[\s\S]{0,80}fail\(402, "spend_cap_exceeded"/);
  });
});

describe("no mixing of custody", () => {
  it("agents cannot open a treasury escrow on a contract listing", () => {
    expect(read("_shared/agent-escrow.ts")).toMatch(/if \(ad\.onchain_listing_id\) return fail\(409, "This listing is settled in the escrow contract\."\)/);
  });
  it("escrow-dispute refuses contract escrows before changing anything", () => {
    const src = read("escrow-dispute/index.ts");
    const guard = src.indexOf('esc.settlement === "contract"');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.indexOf(".update("));
  });
});
