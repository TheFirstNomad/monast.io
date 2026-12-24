// Sellers must not be able to place offers on their own listings through the
// agent entry points, which write with elevated access and skip the table rules.
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

const read = (name: string) =>
  readFileSync(path.resolve(__dirname, `../../supabase/functions/${name}/index.ts`), "utf8");

describe("agent offers on own listings", () => {
  for (const name of ["agent-api", "mcp"]) {
    it(`${name} checks the listing owner before inserting an offer`, () => {
      const src = read(name);
      const insert = src.search(/from\("offers"\)\s*\.insert\(/);
      const guard = src.search(/target\.seller_id === agent\.owner_user_id/);
      expect(insert).toBeGreaterThan(-1);
      expect(guard).toBeGreaterThan(-1);
      expect(guard).toBeLessThan(insert);
    });
  }
});
