import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { NextRequest, NextResponse } from "next/server";
import { sql, type Db } from "./db";
import { env } from "./env";
import { unauthorized } from "./errors";

export const SESSION_COOKIE = "gr8r_session";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  title: string | null;
  color: string;
  tz: string;
};

export type Auth = { user: AuthUser; sessionId: string };

const secret = () => new TextEncoder().encode(env().JWT_SECRET);

export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export async function createSession(db: Db, userId: string, req: NextRequest) {
  const ttlDays = env().SESSION_TTL_DAYS;
  const expires = new Date(Date.now() + ttlDays * 86_400_000);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const [s] = await db<{ id: string }[]>`
    INSERT INTO sessions (user_id, user_agent, ip, expires_at)
    VALUES (${userId}, ${req.headers.get("user-agent")?.slice(0, 300) ?? null}, ${ip}, ${expires})
    RETURNING id`;
  const token = await new SignJWT({ sid: s.id })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(secret());
  return { token, expires, sessionId: s.id };
}

export function setSessionCookie(res: NextResponse, token: string, expires: Date) {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env().COOKIE_SECURE,
    path: "/",
    expires,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

function readToken(req: NextRequest): string | null {
  const h = req.headers.get("authorization");
  if (h?.startsWith("Bearer ")) return h.slice(7);
  return req.cookies.get(SESSION_COOKIE)?.value ?? null;
}

export async function getAuth(req: NextRequest): Promise<Auth | null> {
  const token = readToken(req);
  if (!token) return null;
  let sid: string, sub: string;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    sid = String(payload.sid);
    sub = String(payload.sub);
  } catch {
    return null;
  }
  const rows = await sql()<AuthUser[]>`
    SELECT u.id, u.email, u.name, u.avatar_url, u.title, u.color, u.tz
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ${sid} AND s.user_id = ${sub} AND s.revoked_at IS NULL AND s.expires_at > now()`;
  if (!rows.length) return null;
  // presence: refresh at most every 5 minutes per session
  sql()`UPDATE sessions SET last_used_at = now() WHERE id = ${sid} AND last_used_at < now() - interval '5 minutes'
        RETURNING 1`.then((r) => (r.length ? sql()`UPDATE users SET last_seen_at = now() WHERE id = ${sub}` : null)).catch(() => {});
  return { user: rows[0], sessionId: sid };
}

export async function requireAuth(req: NextRequest): Promise<Auth> {
  const a = await getAuth(req);
  if (!a) throw unauthorized();
  return a;
}

export { rateLimit } from "./ratelimit";

export function clientIp(req: NextRequest) {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}
