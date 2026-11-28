import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { createSession, hashPassword, setSessionCookie } from "@/lib/auth";
import { consumeToken } from "@/lib/tokens";
import { Name, Password } from "@/lib/schemas";
import { audit } from "@/lib/audit";

/** Activates invited memberships and lets a new user set their password. */
export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.object({ token: z.string().min(10).max(200), password: Password.optional(), name: Name.optional() }));
  const out = await tx(async (t) => {
    const userId = await consumeToken(t, v.token, "invite");
    const [u] = await t<{ passwordHash: string | null }[]>`SELECT password_hash FROM users WHERE id = ${userId}`;
    if (!u.passwordHash && !v.password) throw Object.assign(new Error(), { code: "23502" });
    if (v.password) await t`UPDATE users SET password_hash = ${await hashPassword(v.password)} WHERE id = ${userId}`;
    if (v.name) await t`UPDATE users SET name = ${v.name} WHERE id = ${userId}`;
    await t`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${userId}`;
    const ws = await t`UPDATE workspace_members SET status = 'active', joined_at = now()
                       WHERE user_id = ${userId} AND status = 'invited' RETURNING workspace_id`;
    for (const w of ws) await audit(t, { workspaceId: w.workspaceId, actor: { id: userId }, action: "member.joined", targetType: "user", targetId: userId });
    return { s: await createSession(t, userId, req), workspaces: ws.map((w) => w.workspaceId) };
  });
  const res = json({ ok: true, workspaces: out.workspaces });
  setSessionCookie(res, out.s.token, out.s.expires);
  return res;
});
