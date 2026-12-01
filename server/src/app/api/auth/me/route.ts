import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireAuth } from "@/lib/auth";
import { Name } from "@/lib/schemas";

export const GET = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const [u] = await sql()`SELECT email_verified_at, is_super_admin FROM users WHERE id = ${a.user.id}`;
  const workspaces = await sql()`
    SELECT w.id, w.name, w.url, w.color AS c, w.plan, w.brand, m.role FROM workspace_members m
    JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ${a.user.id} AND m.status = 'active' ORDER BY m.joined_at`;
  return json({ user: { ...a.user, emailVerified: !!u.emailVerifiedAt, isSuperAdmin: u.isSuperAdmin }, workspaces });
});

const Patch = z.object({
  name: Name.optional(),
  title: z.string().max(120).optional(),
  c: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  tz: z.string().max(80).optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
});

export const PATCH = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const v = await body(req, Patch);
  await sql()`UPDATE users SET name = coalesce(${v.name ?? null}, name), title = coalesce(${v.title ?? null}, title),
                color = coalesce(${v.c ?? null}, color), tz = coalesce(${v.tz ?? null}, tz),
                avatar_url = CASE WHEN ${v.avatarUrl !== undefined} THEN ${v.avatarUrl ?? null} ELSE avatar_url END
              WHERE id = ${a.user.id}`;
  return json({ ok: true });
});

/**
 * GDPR Art. 17 erasure of the signed-in account. Requires the password (or a 2FA code for SSO-only
 * accounts). Personal data is scrubbed; content written in shared workspaces stays, attributed to
 * "Deleted user". Owners must transfer workspaces that have other members first.
 */
export const DELETE = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const v = await body(req, z.object({ password: z.string().optional(), code: z.string().optional(), confirm: z.literal("DELETE") }));
  const { verifyPassword } = await import("@/lib/auth");
  const { checkSecondFactor } = await import("@/lib/totp");
  const { tx } = await import("@/lib/db");
  const { audit } = await import("@/lib/audit");
  const { ApiError, forbidden } = await import("@/lib/errors");
  await tx(async (t) => {
    const [u] = await t<{ passwordHash: string | null; totpEnabledAt: Date | null; email: string }[]>`
      SELECT password_hash, totp_enabled_at, email FROM users WHERE id = ${a.user.id} FOR UPDATE`;
    const okPw = u.passwordHash && v.password ? await verifyPassword(v.password, u.passwordHash) : false;
    const ok2 = !okPw && u.totpEnabledAt && v.code ? (await checkSecondFactor(t, a.user.id, { code: v.code })).ok : false;
    if (!okPw && !ok2) throw new ApiError(400, "reauth_failed", "Confirm with your password (or a 2FA code) to delete your account");
    const blocking = await t`
      SELECT w.name FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = ${a.user.id} AND m.role = 'owner'
        AND EXISTS (SELECT 1 FROM workspace_members o WHERE o.workspace_id = w.id AND o.user_id <> ${a.user.id} AND o.status = 'active')`;
    if (blocking.length) throw forbidden(`Transfer ownership of ${blocking.map((b) => b.name).join(", ")} first`);
    // workspaces you own alone go with you
    await t`DELETE FROM workspaces w WHERE EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = w.id AND m.user_id = ${a.user.id} AND m.role = 'owner')`;
    await t`DELETE FROM workspace_members WHERE user_id = ${a.user.id}`;
    await t`DELETE FROM project_members WHERE user_id = ${a.user.id}`;
    for (const q of [t`DELETE FROM sessions WHERE user_id = ${a.user.id}`, t`DELETE FROM identities WHERE user_id = ${a.user.id}`,
      t`DELETE FROM auth_tokens WHERE user_id = ${a.user.id}`, t`DELETE FROM favorites WHERE user_id = ${a.user.id}`,
      t`DELETE FROM saved_views WHERE user_id = ${a.user.id}`, t`DELETE FROM notifications WHERE user_id = ${a.user.id}`,
      t`DELETE FROM telegram_links WHERE user_id = ${a.user.id}`, t`DELETE FROM telegram_link_codes WHERE user_id = ${a.user.id}`]) await q;
    await t`UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ${a.user.id}`;
    await t`UPDATE users SET name = 'Deleted user', email = ${"deleted+" + a.user.id + "@invalid.gr8r"}, password_hash = NULL, title = '',
              avatar_url = NULL, tz = '—', prefs = '{}', notif_prefs = '{}', recent_searches = '{}', totp_secret_enc = NULL,
              totp_pending_enc = NULL, totp_enabled_at = NULL, recovery_codes = '{}', deleted_at = now() WHERE id = ${a.user.id}`;
    await audit(t, { actor: { id: a.user.id }, action: "user.erased", targetType: "user", targetId: a.user.id });
  });
  const res = json({ deleted: true });
  res.cookies.set("gr8r_session", "", { path: "/", maxAge: 0 });
  return res;
});
