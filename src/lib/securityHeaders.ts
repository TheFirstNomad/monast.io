/**
 * Response headers for the live site.
 *
 * Applied only on monast.io and www.monast.io, so the Lovable preview and any
 * other host keep working exactly as before. The page also carries a
 * Content-Security-Policy meta tag, but browsers ignore frame-ancestors inside
 * a meta tag, so framing protection has to come from a real header.
 */
const LIVE_HOSTS = new Set(["monast.io", "www.monast.io"]);

export const isLiveHost = (hostname: string): boolean => LIVE_HOSTS.has(hostname.toLowerCase());

export function withSecurityHeaders(request: Request, response: Response): Response {
  let hostname = "";
  try {
    hostname = new URL(request.url).hostname;
  } catch {
    return response;
  }
  if (!isLiveHost(hostname)) return response;
  // Upgrade responses (101) and anything carrying a socket are passed through untouched.
  if (response.status === 101 || (response as unknown as { webSocket?: unknown }).webSocket) return response;

  const headers = new Headers(response.headers);

  const csp = headers.get("content-security-policy");
  if (!csp) headers.set("content-security-policy", "frame-ancestors 'none'");
  else if (!/frame-ancestors/i.test(csp)) headers.set("content-security-policy", `${csp}; frame-ancestors 'none'`);

  headers.set("x-frame-options", "DENY");
  headers.set("x-content-type-options", "nosniff");
  // One year, this exact host only (no subdomains, no preload) until it has proven safe.
  headers.set("strict-transport-security", "max-age=31536000");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");

  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
