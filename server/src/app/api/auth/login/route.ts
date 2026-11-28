import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { clientIp, rateLimit, verifyPassword } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { Email } from "@/lib/schemas";
import { audit } from "@/lib/audit";
import { counters } from "@/lib/metrics";
import { enforcedSsoFor, issueMfaToken, signedIn } from "@/lib/session";

const Body = z.object({ email: Email, password: z.string().min(1).max(200) });
// a real bcrypt hash, so unknown emails cost the same time as known ones
const DUMMY = "$2b$12$SNoWxrHlmBFLeD0XRZnL6OoueJfKg6orXIdQZCCS2WUCeHMH7mH9.";

/**
 * Password sign-in. Responses:
 *  200 { user, token }                   signed in
 *  200 { mfaRequired: true, mfaToken }   2FA on → POST /api/auth/2fa/verify
 *  403 { code: "sso_required" }          the email domain must use its SSO connection
 */
export const POST = route(async (req: NextRequest) => {
  const v = await body(req, Body);
  // per-IP is generous (offices share NAT addresses); per-account is strict
  await rateLimit(`login:${clientIp(req)}`, Number(process.env.RATE_LOGIN_PER_IP ?? 300), 15 * 60_000);
  await rateLimit(`login:${v.email}`, 10, 15 * 60_000);
  const [u] = await sql()<{ id: string; name: string; passwordHash: string | null; totpEnabledAt: Date | null; deletedAt: Date | null }[]>`
    SELECT id, name, password_hash, totp_enabled_at, deleted_at FROM users WHERE email = ${v.email}`;
  const ok = await verifyPassword(v.password, u?.passwordHash ?? DUMMY);
  if (!u || !u.passwordHash || !ok || u.deletedAt) {
    counters.logins.inc({ method: "password", result: "fail" });
    await audit(null, { actor: u ? { id: u.id, email: v.email } : { id: "", email: v.email }, action: "auth.login_failed", metadata: { reason: "bad_credentials" } });
    throw new ApiError(401, "invalid_credentials", "Email or password is incorrect");
  }
  const sso = await enforcedSsoFor(v.email, u.id);
  if (sso) {
    await audit(null, { actor: { id: u.id, email: v.email }, workspaceId: sso.workspaceId, action: "auth.login_blocked", metadata: { reason: "sso_required" } });
    throw new ApiError(403, "sso_required", `Your organization requires single sign-on (${sso.name}).`, { connectionId: sso.id });
  }
  if (u.totpEnabledAt) return json({ mfaRequired: true, mfaToken: await issueMfaToken(u.id, "password") });
  return signedIn(req, sql(), { id: u.id, email: v.email, name: u.name }, "password");
});
