import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { putView } from "@/lib/domain";
import { current, genId } from "@/lib/resources";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const views = await sql()`SELECT id, project_id AS project, name, type, filters FROM saved_views
                            WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${ctx.user.id} ORDER BY created_at`;
  return json({ views });
});

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => current(t, ctx, "view", await putView(t, ctx, { ...v, id: typeof v.id === "string" ? v.id : genId("v") }))), 201);
});
