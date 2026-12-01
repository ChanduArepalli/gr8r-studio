import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, query, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { projectsQuery, toProject, loadProject } from "@/lib/model";
import { putProject } from "@/lib/domain";
import { genId } from "@/lib/resources";

const Q = z.object({
  archived: z.enum(["true", "false", "all"]).default("false"),
  status: z.string().optional(),
  team: z.string().optional(),
});

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const q = query(req, Q);
  const db = sql();
  const filters = db`
    ${q.archived === "all" ? db`` : q.archived === "true" ? db`AND p.archived_at IS NOT NULL` : db`AND p.archived_at IS NULL`}
    ${q.status ? db`AND p.status = ANY(${q.status.split(",")}::project_status[])` : db``}
    ${q.team ? db`AND p.team_id = ${q.team}` : db``}`;
  const rows = await projectsQuery(db, ctx, filters);
  const ids = rows.map((r) => r.id);
  const stats = ids.length
    ? await db<{ projectId: string; total: number; done: number; overdue: number }[]>`
        SELECT project_id, count(*)::int AS total, count(*) FILTER (WHERE status_category = 'done')::int AS done,
               count(*) FILTER (WHERE status_category <> 'done' AND due_date < current_date)::int AS overdue
        FROM tasks WHERE project_id IN ${db(ids)} AND archived_at IS NULL GROUP BY project_id`
    : [];
  const sm = new Map(stats.map((s) => [s.projectId, s]));
  return json({
    projects: rows.map((r) => {
      const s = sm.get(r.id);
      return { ...toProject(r), stats: { total: s?.total ?? 0, done: s?.done ?? 0, overdue: s?.overdue ?? 0,
        progress: s?.total ? Math.round((s.done / s.total) * 100) : 0 } };
    }),
  });
});

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.record(z.string(), z.unknown()));
  const p = await withCtx(req, async (t, ctx) => {
    const id = await putProject(t, ctx, { lead: ctx.user.id, ...v, id: typeof v.id === "string" ? v.id : genId("p") }, { log: true });
    return loadProject(t, ctx, id);
  });
  return json(p, 201);
});
