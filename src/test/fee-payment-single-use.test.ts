// One payment buys one paid feature: a transfer used for Pro cannot also
// feature a listing, and the other way round.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");

describe("one payment, one paid feature", () => {
  it("Pro activation refuses a payment already used for a promotion", () => {
    const src = read("supabase/functions/pro-activate/index.ts");
    const check = src.indexOf('from("promotions")');
    const grant = src.indexOf('from("pro_subscriptions").insert');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(grant);
  });

  it("promotion checkout refuses a payment already used for Pro", () => {
    const src = read("supabase/functions/promote-checkout/index.ts");
    const check = src.indexOf('from("pro_subscriptions")');
    const grant = src.indexOf('from("promotions").insert');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(grant);
    expect(src).toContain("String(body.tx_hash).toLowerCase()");
  });

  it("the database enforces it on both tables", () => {
    const dir = "drizzle/migrations";
    const file = readdirSync(dir).find((f) => f.includes("one_payment_one_paid_feature"));
    expect(file).toBeTruthy();
    const sql = read(`${dir}/${file}`);
    expect(sql).toContain("ON public.pro_subscriptions");
    expect(sql).toContain("ON public.promotions");
    expect(sql).toContain("pg_advisory_xact_lock");
  });
});
