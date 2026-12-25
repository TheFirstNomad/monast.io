import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { pageMetaFor } from "@/lib/pageMeta";

// The agent section (/agents, /escrow-api, /agent-billing) is hidden on purpose
// (owner decision, 21 Dec 2026), so those routes are intentionally absent.
const EXPECTED_ROUTES = [
  "/", "/auth", "/post-ad", "/edit-ad/$id", "/ad/$id", "/browse", "/apps", "/crypto-coins", "/nfts", "/domains",
  "/dashboard", "/favorites", "/purchases", "/buy/$adId", "/settings", "/account", "/messages/", "/messages/$adId/$otherId",
  "/transactions", "/wallet", "/seller/$id", "/pricing", "/pro", "/reputation", "/analytics", "/disputes", "/bulk-import",
  "/for-freelancers", "/for-crypto-traders", "/for-domain-sellers", "/publish/$adId", "/promote/$adId", "/escrow/$id",
  "/admin/treasury", "/admin/disputes", "/admin/reports", "/admin/roles",
];

const tree = readFileSync("src/routeTree.gen.ts", "utf8");
const known = new Set([...tree.matchAll(/fullPath: '([^']*)'/g)].map((m) => m[1]));

describe("route parity after the TanStack migration", () => {
  it("still serves every page the app had", () => {
    const missing = EXPECTED_ROUTES.filter((r) => !known.has(r));
    expect(missing).toEqual([]);
  });

  it("every public sitemap URL is a real route", () => {
    const xml = readFileSync("public/sitemap.xml", "utf8");
    const paths = [...xml.matchAll(/<loc>https:\/\/monast\.io([^<]*)<\/loc>/g)].map((m) => m[1] || "/");
    expect(paths.length).toBeGreaterThan(5);
    const bad = paths.filter((p) => !known.has(p) && !known.has(`${p}/`));
    expect(bad).toEqual([]);
  });

  it("keeps the static files crawlers need", () => {
    for (const f of ["public/robots.txt", "public/sitemap.xml", "public/favicon.png"]) {
      expect(existsSync(f)).toBe(true);
    }
    expect(readFileSync("public/robots.txt", "utf8")).toContain("Sitemap: https://monast.io/sitemap.xml");
  });

  it("every public sitemap page has its own title and description for the server HTML", () => {
    const xml = readFileSync("public/sitemap.xml", "utf8");
    const paths = [...xml.matchAll(/<loc>https:\/\/monast\.io([^<]*)<\/loc>/g)].map((m) => m[1] || "/").filter((p) => p !== "/");
    const missing = paths.filter((p) => !pageMetaFor(p));
    expect(missing).toEqual([]);
    for (const p of paths) {
      const meta = pageMetaFor(p)!;
      expect(meta.title.endsWith("| Monast")).toBe(true);
      expect(meta.description.length).toBeGreaterThan(30);
    }
  });

  it("private and unknown pages keep the site defaults", () => {
    for (const p of ["/account", "/escrow/abc", "/buy/1", "/admin/roles", "/nope"]) expect(pageMetaFor(p)).toBeUndefined();
    expect(pageMetaFor("/browse/")?.path).toBe("/browse");
  });
});
