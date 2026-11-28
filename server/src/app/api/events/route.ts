import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, query, route } from "@/lib/http";
import { requireWorkspace, visibleProjects } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { putEvent } from "@/lib/domain";
import { current, genId } from "@/lib/resources";

const Q = z.object({ from: z.string().optional(), to: z.string().optional(), project: z.string().optional() });

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const q = query(req, Q);
  const db = sql();
  const events = await db`
    SELECT e.id, e.title, e.date, e.time, e.project_id AS project FROM events e LEFT JOIN projects p ON p.id = e.project_id
    WHERE e.workspace_id = ${ctx.workspaceId} AND (e.project_id IS NULL OR ${visibleProjects(db, ctx)})
      ${q.from ? db`AND e.date >= ${q.from}` : db``} ${q.to ? db`AND e.date <= ${q.to}` : db``}
      ${q.project ? db`AND e.project_id = ${q.project}` : db``}
    ORDER BY e.date, e.time`;
  return json({ events });
});

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => current(t, ctx, "event", await putEvent(t, ctx, { ...v, id: typeof v.id === "string" ? v.id : genId("e") }))), 201);
});
