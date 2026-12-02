import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { issueToken } from "@/lib/tokens";
import { auditCtx } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";
import { appUrl, sendTemplate } from "@/lib/mailer";

type P = RouteCtx<{ id: string }>;
const ROLE: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" };

/**
 * Admins: a fresh invite link for someone who hasn't joined yet, to copy and share another way
 * (chat, in person). Creating it cancels the previous link. With {"send": true} it is also
 * emailed ("Resend invite"). The response says whether the email was actually delivered.
 */
export const POST = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const v = await body(req, z.object({ send: z.boolean().default(false) }).default({ send: false }));
  const out = await withCtx(req, async (t, ctx) => {
    const [m] = await t<{ status: string; role: string; email: string; wsName: string }[]>`
      SELECT m.status, m.role, u.email, w.name AS ws_name
      FROM workspace_members m JOIN users u ON u.id = m.user_id JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.workspace_id = ${ctx.workspaceId} AND m.user_id = ${id}`;
    if (!m) throw notFound("Member");
    if (m.status !== "invited") throw badRequest(`${m.email} has already joined`);
    const token = await issueToken(t, id, "invite", 14 * 24);
    await auditCtx(t, ctx, v.send ? "member.invite_resent" : "member.invite_link_created", { type: "user", id }, { email: m.email });
    return { ...m, token, inviter: ctx.user.name, workspaceId: ctx.workspaceId };
  }, "admin");
  const link = `${appUrl()}/#accept-invite?token=${out.token}`;
  let emailed = false;
  if (v.send) {
    const r = await sendTemplate("invitations.member_invite", out.email, { inviterName: out.inviter, workspaceName: out.wsName, role: ROLE[out.role] ?? "Member", link }, { workspaceId: out.workspaceId });
    emailed = r.delivered;
  }
  return json({ link, email: out.email, emailed, expiresInDays: 14 });
});
