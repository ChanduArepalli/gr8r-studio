import { NextResponse, type NextRequest } from "next/server";
import { connectionForEmail, getConnection, oidcStart, samlFor, signRelay, safeReturn } from "@/lib/sso";
import { ssoFailure } from "@/lib/sso-http";
import { ApiError } from "@/lib/errors";
import { clientIp, rateLimit } from "@/lib/auth";
import { route } from "@/lib/http";

/** Browser entry point: /api/auth/sso/start?email=ann@acme.com  (or ?connection=sso…) [&returnTo=/#home] */
export const GET = route(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  try {
    await rateLimit(`sso-start:${clientIp(req)}`, 30, 60_000);
    const email = (p.get("email") ?? "").trim().toLowerCase();
    const c = p.get("connection") ? await getConnection(p.get("connection")!) : email ? await connectionForEmail(email) : null;
    if (!c || !c.enabled) throw new ApiError(404, "no_sso", "Single sign-on isn't set up for this email domain");
    const returnTo = safeReturn(p.get("returnTo") ?? "/#home");
    if (c.type === "oidc") {
      const { url, cookie } = await oidcStart(c, returnTo, email || undefined);
      const res = NextResponse.redirect(url, 302);
      res.cookies.set("gr8r_sso", cookie, { httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE === "true", path: "/api/auth/sso", maxAge: 600 });
      return res;
    }
    const url = await samlFor(c).getAuthorizeUrlAsync(await signRelay(c.id, returnTo), undefined, {});
    return NextResponse.redirect(url, 302);
  } catch (e) {
    return ssoFailure(e);
  }
});
