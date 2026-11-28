import { NextResponse, type NextRequest } from "next/server";
import { sql, tx } from "./db";
import { createSession, setSessionCookie } from "./auth";
import { audit } from "./audit";
import { counters } from "./metrics";
import { ApiError } from "./errors";
import { log } from "./logger";
import { provision, publicUrl, safeReturn, STATE_COOKIE, type Connection } from "./sso";

/** Completes an SSO sign-in: provision, session cookie, redirect into the app. */
export async function finishSso(req: NextRequest, c: Connection, idn: { subject: string; email: string; name: string }, returnTo: string) {
  const { user, session } = await tx(async (t) => {
    const user = await provision(t, c, idn);
    const session = await createSession(t, user.id, req);
    await t`UPDATE users SET last_seen_at = now() WHERE id = ${user.id}`;
    return { user, session };
  });
  await audit(sql(), { workspaceId: c.workspaceId, actor: { id: user.id, email: user.email }, action: "auth.login", targetType: "user", targetId: user.id, metadata: { method: `sso:${c.type}`, connection: c.id } });
  counters.logins.inc({ method: `sso_${c.type}`, result: "ok" });
  const res = NextResponse.redirect(`${publicUrl()}${safeReturn(returnTo)}`, 303);
  setSessionCookie(res, session.token, session.expires);
  res.cookies.set(STATE_COOKIE, "", { path: "/api/auth/sso", maxAge: 0 });
  // Land in the workspace that owns this connection
  res.cookies.set("gr8r_ws_hint", c.workspaceId, { path: "/", maxAge: 60, sameSite: "lax" });
  return res;
}

export function ssoFailure(e: unknown, connectionWs?: string) {
  const msg = e instanceof ApiError ? e.message : "Single sign-on failed. Try again or contact your administrator.";
  if (!(e instanceof ApiError)) log.error({ err: (e as Error)?.message }, "sso failure");
  counters.logins.inc({ method: "sso", result: "fail" });
  void audit(null, { workspaceId: connectionWs ?? null, action: "auth.sso_failed", metadata: { reason: e instanceof ApiError ? e.code : "error", message: msg } });
  const res = NextResponse.redirect(`${publicUrl()}/#login?sso_error=${encodeURIComponent(msg)}`, 303);
  res.cookies.set(STATE_COOKIE, "", { path: "/api/auth/sso", maxAge: 0 });
  return res;
}
