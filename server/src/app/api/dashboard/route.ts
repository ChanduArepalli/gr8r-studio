import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireWorkspace, visibleProjects } from "@/lib/access";

/** Home/overview numbers for the caller, computed in one round-trip. */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const db = sql();
  const vis = visibleProjects(db, ctx);
  const [[mine], byStatus, byProject, workload] = await Promise.all([
    db`SELECT count(*) FILTER (WHERE t.status_category <> 'done')::int AS open,
              count(*) FILTER (WHERE t.status_category <> 'done' AND t.due_date < current_date)::int AS overdue,
              count(*) FILTER (WHERE t.status_category <> 'done' AND t.due_date = current_date)::int AS due_today,
              count(*) FILTER (WHERE t.status_category <> 'done' AND t.due_date BETWEEN current_date AND current_date + 7)::int AS due_week,
              count(*) FILTER (WHERE t.completed_at > now() - interval '7 days')::int AS done_week
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE ${vis} AND t.archived_at IS NULL AND t.assignee_id = ${ctx.user.id}`,
    db`SELECT t.status, count(*)::int AS n FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE ${vis} AND t.archived_at IS NULL AND p.archived_at IS NULL GROUP BY t.status`,
    db`SELECT p.id, p.name, p.key, p.status, p.due_date AS due,
              count(t.id)::int AS total, count(t.id) FILTER (WHERE t.status_category = 'done')::int AS done,
              count(t.id) FILTER (WHERE t.status_category <> 'done' AND t.due_date < current_date)::int AS overdue
       FROM projects p LEFT JOIN tasks t ON t.project_id = p.id AND t.archived_at IS NULL
       WHERE ${vis} AND p.archived_at IS NULL GROUP BY p.id ORDER BY p.position`,
    db`SELECT t.assignee_id AS id, count(*)::int AS open,
              count(*) FILTER (WHERE t.due_date < current_date)::int AS overdue
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE ${vis} AND t.archived_at IS NULL AND t.status_category <> 'done' AND t.assignee_id IS NOT NULL
       GROUP BY t.assignee_id ORDER BY open DESC`,
  ]);
  return json({
    me: mine,
    byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
    projects: byProject.map((p) => ({ ...p, progress: p.total ? Math.round((p.done / p.total) * 100) : 0 })),
    workload,
  });
});
