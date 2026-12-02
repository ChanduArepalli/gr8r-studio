import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { createSession, getAuth, hashPassword, setSessionCookie } from "@/lib/auth";
import { consumeToken } from "@/lib/tokens";
import { ApiError } from "@/lib/errors";
import { Name, Password } from "@/lib/schemas";
import { audit } from "@/lib/audit";

/**
 * Accepts an invitation.
 *  - New user (no password, never signed in): sets their password and name, then signs them in.
 *  - Existing account: the link alone is not enough (an admin can copy invite links), so the
 *    person must already be signed in as that account. Then the membership is activated. The
 *    token stays unused until then (the transaction rolls back).
 */
export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.object({ token: z.string().min(10).max(200), password: Password.optional(), name: Name.optional() }));
  const auth = await getAuth(req);
  const out = await tx(async (t) => {
    const userId = await consumeToken(t, v.token, "invite");
    const [u] = await t<{ email: string; existing: boolean }[]>`
      SELECT email,
             (password_hash IS NOT NULL OR email_verified_at IS NOT NULL
              OR EXISTS (SELECT 1 FROM identities i WHERE i.user_id = users.id)
              OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = users.id AND m.status = 'active')) AS existing
      FROM users WHERE id = ${userId}`;
    if (u.existing && auth?.user.id !== userId)
      throw new ApiError(409, "sign_in_required", `${u.email} already has an account. Sign in as ${u.email}, then open the invite link again.`);
    if (!u.existing) {
      if (!v.password) throw new ApiError(400, "password_required", "Choose a password to join");
      await t`UPDATE users SET password_hash = ${await hashPassword(v.password)}, email_verified_at = now() WHERE id = ${userId}`;
      if (v.name) await t`UPDATE users SET name = ${v.name} WHERE id = ${userId}`;
    }
    const ws = await t`UPDATE workspace_members SET status = 'active', joined_at = now()
                       WHERE user_id = ${userId} AND status = 'invited' RETURNING workspace_id`;
    for (const w of ws) await audit(t, { workspaceId: w.workspaceId, actor: { id: userId }, action: "member.joined", targetType: "user", targetId: userId });
    return { s: u.existing ? null : await createSession(t, userId, req), workspaces: ws.map((w) => w.workspaceId) };
  });
  const res = json({ ok: true, workspaces: out.workspaces });
  if (out.s) setSessionCookie(res, out.s.token, out.s.expires);
  return res;
});
