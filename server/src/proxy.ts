import { NextResponse, type NextRequest } from "next/server";

/**
 * Next.js 16 request proxy (formerly middleware): CORS for the Vite dev server / separate SPA origins,
 * plus baseline security headers on every API response. Same-origin traffic through nginx needs no CORS.
 */
const origins = (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function proxy(req: NextRequest) {
  const origin = req.headers.get("origin");
  const allowed = origin && origins.includes(origin) ? origin : null;

  if (req.method === "OPTIONS") {
    const res = new NextResponse(null, { status: allowed ? 204 : 403 });
    if (allowed) cors(res, allowed);
    return res;
  }

  // CSRF guard for cookie-authenticated writes: cross-site requests must come from an allowed origin.
  // Exempt: SAML ACS (the IdP posts cross-site by design; the response is signature-verified) and
  // SCIM (bearer-token only, never cookies).
  const p = req.nextUrl.pathname;
  const exempt = /^\/api\/auth\/sso\/saml\/[^/]+\/acs$/.test(p) || p.startsWith("/api/scim/");
  if (!["GET", "HEAD"].includes(req.method) && origin && !allowed && !exempt) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!host || new URL(origin).host !== host) {
      return NextResponse.json({ error: { code: "forbidden_origin", message: "Origin not allowed" } }, { status: 403 });
    }
  }

  const res = NextResponse.next();
  if (allowed) cors(res, allowed);
  res.headers.set("x-content-type-options", "nosniff");
  res.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  res.headers.set("x-frame-options", "DENY");
  return res;
}

function cors(res: NextResponse, origin: string) {
  res.headers.set("access-control-allow-origin", origin);
  res.headers.set("access-control-allow-credentials", "true");
  res.headers.set("access-control-allow-methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
  res.headers.set("access-control-allow-headers", "content-type,authorization,x-workspace-id");
  res.headers.set("access-control-max-age", "600");
  res.headers.set("vary", "origin");
}

export const config = { matcher: "/api/:path*" };
