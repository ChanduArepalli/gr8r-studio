import type { NextRequest } from "next/server";
import { SignJWT, jwtVerify } from "jose";
import { sql, type Db } from "./db";
import { createSession, setSessionCookie } from "./auth";
import { json } from "./http";
import { audit } from "./audit";
import { counters } from "./metrics";
import { ApiError } from "./errors";

const secret = () => new TextEncoder().encode(process.env.JWT_SECRET ?? "");

/** Creates a session and returns the standard login response (cookie + bearer token). */
export async function signedIn(req: NextRequest, db: Db, user: { id: string; email: string; name: string }, method: string, extra: Record<string, unknown> = {}) {
  const s = await createSession(db, user.id, req);
  await db`UPDATE users SET last_seen_at = now() WHERE id = ${user.id}`;
  const listed = (process.env.SUPERADMIN_EMAILS ?? "").toLowerCase().split(/[,\s]+/).filter(Boolean);
  if (listed.includes(user.email.toLowerCase())) await db`UPDATE users SET is_super_admin = true WHERE id = ${user.id}`;
  await audit(db, { actor: { id: user.id, email: user.email }, action: "auth.login", targetType: "user", targetId: user.id, metadata: { method } });
  counters.logins.inc({ method, result: "ok" });
  const res = json({ user: { id: user.id, name: user.name, email: user.email }, token: s.token, expiresAt: s.expires, ...extra });
  setSessionCookie(res, s.token, s.expires);
  return res;
}

/** Short-lived token proving the password step passed; exchanged at /api/auth/2fa/verify. */
export async function issueMfaToken(userId: string, method: string) {
  return new SignJWT({ purpose: "mfa", method })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(secret());
}

export async function readMfaToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (payload.purpose !== "mfa" || !payload.sub) throw new Error();
    return { userId: payload.sub, method: String(payload.method ?? "password") };
  } catch {
    throw new ApiError(401, "mfa_expired", "Your sign-in attempt expired. Start again.");
  }
}

/** SSO connection that must be used for this email (enforced, enabled), unless the user owns that workspace. */
export async function enforcedSsoFor(email: string, userId: string | null) {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  const [c] = await sql()<{ id: string; workspaceId: string; name: string }[]>`
    SELECT id, workspace_id, name FROM sso_connections
    WHERE enabled AND enforce AND ${domain}::citext = ANY(domains)
      AND NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = sso_connections.workspace_id
                      AND m.user_id = ${userId} AND m.role = 'owner')
    LIMIT 1`;
  return c ?? null;
}
