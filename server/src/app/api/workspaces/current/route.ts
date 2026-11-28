import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { body, json, noContent, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { WorkspaceIn, updateWorkspace, updatePlan } from "@/lib/domain";
import { forbidden } from "@/lib/errors";
import { z } from "zod";
import { audit } from "@/lib/audit";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const [w] = await sql()`SELECT id, name, url, color AS c, brand, plan, created_at FROM workspaces WHERE id = ${ctx.workspaceId}`;
  return json({ ...w, role: ctx.role });
});

export const PATCH = route(async (req: NextRequest) => {
  const v = await body(req, WorkspaceIn.partial().extend({ plan: z.string().optional() }));
  await withCtx(req, async (t, ctx) => {
    const [cur] = await t`SELECT name, url, color AS c, brand FROM workspaces WHERE id = ${ctx.workspaceId}`;
    if (v.name || v.url || v.c || v.brand !== undefined) await updateWorkspace(t, ctx, { ...cur, ...v });
    if (v.plan) await updatePlan(t, ctx, v.plan);
  });
  return json({ ok: true });
});

/** Owner-only: permanently deletes the workspace and everything in it. */
export const DELETE = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  if (ctx.role !== "owner") throw forbidden("Only the owner can delete the workspace");
  await audit(null, { workspaceId: null, actor: { id: ctx.user.id, email: ctx.user.email }, action: "workspace.deleted", targetType: "workspace", targetId: ctx.workspaceId });
  await sql()`DELETE FROM workspaces WHERE id = ${ctx.workspaceId}`;
  return noContent();
});
