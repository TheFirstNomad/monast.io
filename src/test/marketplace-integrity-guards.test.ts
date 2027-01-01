// Rules from the security review: system-set timestamps, final sales, one
// answer per cancellation, private wallet addresses, restricted messaging and
// hidden photos for taken-down listings.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { photoPathFromUrl } from "@/lib/photoPath";

const root = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const sql = read("drizzle/migrations/0016_selected_security_findings_batch.sql");
const cancel = read("supabase/functions/escrow-cancel/index.ts");

describe("database rules", () => {
  it("sets a listing's creation time itself and never lets an update change it", () => {
    expect(sql).toMatch(/NEW\.status := 'pending_fee';[\s\S]*NEW\.created_at := now\(\);/);
    expect(sql).toMatch(/NEW\.created_at := OLD\.created_at;/);
  });
  it("keeps a sold listing sold and freezes status during an open escrow", () => {
    expect(sql).toMatch(/OLD\.status = 'sold' AND NEW\.status IS DISTINCT FROM 'sold' AND auth\.uid\(\) = OLD\.seller_id/);
    expect(sql).toMatch(/NEW\.status IS DISTINCT FROM OLD\.status\s+AND auth\.uid\(\) = OLD\.seller_id AND public\.ad_has_open_escrow\(OLD\.id\)/);
  });
  it("restricts who can be messaged, for every sender including agents", () => {
    expect(sql).toMatch(/CREATE TRIGGER trg_guard_message_insert BEFORE INSERT ON public\.messages/);
    // The rule uses the row's sender, not the session, so elevated agent writes are covered too.
    const fn = sql.slice(sql.indexOf("FUNCTION public.guard_message_insert"), sql.indexOf("trg_guard_message_insert"));
    expect(fn).not.toMatch(/auth\.uid\(\)/);
    expect(fn).toMatch(/a\.seller_id = NEW\.recipient_id/);
  });
  it("lets a recipient change only the read flag", () => {
    for (const col of ["sender_id", "recipient_id", "ad_id", "content", "created_at"]) {
      expect(sql).toContain(`NEW.${col} := OLD.${col};`);
    }
  });
  it("sets offer and review creation times itself", () => {
    expect(sql).toMatch(/trg_pin_offer_created_at BEFORE INSERT ON public\.offers/);
    expect(sql).toMatch(/trg_pin_review_created_at BEFORE INSERT ON public\.reviews/);
  });
  it("hides wallet addresses on profiles and returns only the caller's own", () => {
    expect(sql).toMatch(/REVOKE SELECT \(wallet_address, circle_wallet_address\) ON public\.profiles FROM authenticated, anon/);
    expect(sql).toMatch(/FROM public\.profiles p WHERE p\.id = auth\.uid\(\)/);
  });
  it("locks photos of a listing with an escrow in progress", () => {
    expect(sql.match(/AND NOT public\.ad_photo_locked\(name\)/g)?.length).toBe(3);
  });
});

describe("app code reads wallets only through the own-wallet lookup", () => {
  for (const f of ["src/pages/Wallet.tsx", "src/pages/Settings.tsx", "src/pages/ProSeller.tsx",
    "src/hooks/useCircleWallet.tsx", "src/hooks/useWallet.tsx", "src/lib/payments/sendUsdc.ts"]) {
    it(f, () => {
      const src = read(f);
      expect(src).toContain("fetchMyWalletAddresses");
      expect(src).not.toMatch(/\.select\([^)]*wallet_address/);
    });
  }
});

describe("review follow-ups", () => {
  it("keeps the photo list unchanged during an open escrow", () => {
    const pin = read("drizzle/migrations/0017_pin_listing_photos_during_escrow.sql");
    expect(pin).toMatch(/public\.ad_has_open_escrow\(OLD\.id\) THEN\s+NEW\.images := OLD\.images;/);
  });
  for (const name of ["agent-api", "mcp"]) {
    it(`${name} never returns a seller's wallet address`, () => {
      expect(read(`supabase/functions/${name}/index.ts`)).not.toMatch(/profiles![^)]*wallet_address/);
    });
  }
});

describe("escrow-cancel", () => {
  it("refuses a second mark-delivered", () => {
    expect(cancel).toMatch(/if \(esc\.delivery_marked_at\)[\s\S]{0,120}409/);
    expect(cancel).toMatch(/\.is\("delivery_marked_at", null\)/);
  });
  it("refuses a second decline before writing or notifying", () => {
    const guard = cancel.indexOf("if (isDeclined(esc.cancel_reason))");
    const write = cancel.indexOf("declined by seller");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(write);
  });
});

describe("moderator takedown", () => {
  it("goes through the server step that hides photos", () => {
    const page = read("src/pages/AdminReports.tsx");
    expect(page).toContain("moderateTakedown(");
    expect(page).not.toMatch(/from\("ads"\)\s*\.update/);
    const server = read("src/lib/moderation.server.ts");
    expect(server.indexOf("Moderators only")).toBeLessThan(server.indexOf('.update({ status: "removed"'));
    expect(server).toContain('destinationBucket: PRIVATE_BUCKET');
  });
  it("only accepts plain photo paths in the public bucket", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const base = "https://x.supabase.co/storage/v1/object/public/ad-photos/";
    expect(photoPathFromUrl(`${base}${id}/a.webp`, "ad-photos")).toBe(`${id}/a.webp`);
    expect(photoPathFromUrl(`${base}${id}/a.webp?x=1`, "ad-photos")).toBe(`${id}/a.webp`);
    expect(photoPathFromUrl(`${base}${id}/../other/a.webp`, "ad-photos")).toBeNull();
    expect(photoPathFromUrl(`${base}${id}/%2E%2E%2Fb.webp`, "ad-photos")).toBeNull();
    expect(photoPathFromUrl("https://evil.example/a.webp", "ad-photos")).toBeNull();
    expect(photoPathFromUrl(`https://x/storage/v1/object/public/other/${id}/a.webp`, "ad-photos")).toBeNull();
  });
});
