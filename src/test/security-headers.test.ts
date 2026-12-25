import { describe, expect, it } from "vitest";
import { withSecurityHeaders } from "@/lib/securityHeaders";

const res = () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } });

describe("security headers", () => {
  it("adds framing, sniffing, transport and referrer protection on monast.io", () => {
    const out = withSecurityHeaders(new Request("https://monast.io/browse"), res());
    expect(out.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(out.headers.get("x-frame-options")).toBe("DENY");
    expect(out.headers.get("x-content-type-options")).toBe("nosniff");
    expect(out.headers.get("strict-transport-security")).toBe("max-age=31536000");
    expect(out.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(out.headers.get("content-type")).toBe("text/html");
  });

  it("also covers www.monast.io", () => {
    const out = withSecurityHeaders(new Request("https://www.monast.io/"), res());
    expect(out.headers.get("x-frame-options")).toBe("DENY");
  });

  it("leaves every other host alone, so the editor preview keeps working", () => {
    for (const url of ["https://id-preview--abc.lovable.app/", "https://monast-secure-swap.lovable.app/", "http://localhost:5173/"]) {
      const out = withSecurityHeaders(new Request(url), res());
      expect(out.headers.get("x-frame-options")).toBeNull();
      expect(out.headers.get("content-security-policy")).toBeNull();
    }
  });

  it("keeps the body, status and an existing policy", async () => {
    const base = new Response("hello", { status: 404, headers: { "content-security-policy": "default-src 'self'" } });
    const out = withSecurityHeaders(new Request("https://monast.io/x"), base);
    expect(out.status).toBe(404);
    expect(await out.text()).toBe("hello");
    expect(out.headers.get("content-security-policy")).toBe("default-src 'self'; frame-ancestors 'none'");
  });

  it("does not add includeSubDomains or preload", () => {
    const out = withSecurityHeaders(new Request("https://monast.io/"), res());
    expect(out.headers.get("strict-transport-security")).not.toMatch(/includeSubDomains|preload/i);
  });
});
