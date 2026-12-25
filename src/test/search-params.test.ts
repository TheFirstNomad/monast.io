import { describe, expect, it } from "vitest";
import { parseSearchPlain, stringifySearchPlain } from "@/lib/searchParams";

describe("plain query strings", () => {
  it("keeps number-like and true/false values exactly as typed", () => {
    expect(parseSearchPlain("?page=2&flag=true&q=bitcoin")).toEqual({ page: "2", flag: "true", q: "bitcoin" });
    expect(stringifySearchPlain({ page: "2", flag: "true", q: "bitcoin" })).toBe("?page=2&flag=true&q=bitcoin");
  });

  it("never wraps values in quotes", () => {
    expect(stringifySearchPlain({ page: 2 })).toBe("?page=2");
    expect(stringifySearchPlain({ min_price: "10.5" })).not.toContain("%22");
  });

  it("round-trips and drops empty values", () => {
    const s = stringifySearchPlain({ a: "x y", b: undefined, c: null });
    expect(s).toBe("?a=x+y");
    expect(parseSearchPlain(s)).toEqual({ a: "x y" });
    expect(stringifySearchPlain({})).toBe("");
  });
});
