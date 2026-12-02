import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { membersQuery, toMember } from "@/lib/model";
import { putMember } from "@/lib/domain";
import { genId } from "@/lib/resources";
import { sendTemplate, appUrl } from "@/lib/mailer";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  return json({ members: (await membersQuery(sql(), ctx.workspaceId)).map(toMember) });
});

const Invite = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().max(120).optional(),
  role: z.enum(["Admin", "Member", "Guest"]).default("Member"),
  team: z.string().optional(),
  title: z.string().max(120).optional(),
});

/** Invite someone by email. Returns the invite link (also sent through the mail hook). */
export const POST = route(async (req: NextRequest) => {
  const v = await body(req, Invite);
  const out = await withCtx(req, async (t, ctx) => {
    const name = v.name || v.email.split("@")[0].replace(/\b\w/g, (c) => c.toUpperCase());
    const r = await putMember(t, ctx, { id: genId("m"), name, email: v.email, role: v.role, team: v.team ?? "", title: v.title ?? "Member", status: "invited" });
    const [w] = await t<{ name: string }[]>`SELECT name FROM workspaces WHERE id = ${ctx.workspaceId}`;
    return { ...r, inviter: ctx.user.name, workspaceName: w.name, workspaceId: ctx.workspaceId };
  }, "admin");
  const link = out.inviteToken ? `${appUrl()}/#accept-invite?token=${out.inviteToken}` : null;
  const sent = link
    ? await sendTemplate("invitations.member_invite", v.email, { inviterName: out.inviter, workspaceName: out.workspaceName, role: v.role, link }, { workspaceId: out.workspaceId })
    : null;
  return json({ id: out.id, inviteLink: link, emailed: !!sent?.delivered }, 201);
});
