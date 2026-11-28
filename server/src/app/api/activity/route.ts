import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { json, query, route } from "@/lib/http";
import { requireWorkspace, visibleProjects } from "@/lib/access";

const Q = z.object({
  project: z.string().optional(),
  task: z.string().optional(),
  by: z.string().optional(),
  before: z.coerce.number().optional(), // epoch ms cursor
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const q = query(req, Q);
  const db = sql();
  const rows = await db`
    SELECT a.id, a.actor_id AS by, a.verb, a.task_id AS task, a.project_id AS project, a.extra,
           (extract(epoch FROM a.created_at) * 1000)::bigint AS at
    FROM activity a LEFT JOIN projects p ON p.id = a.project_id
    WHERE a.workspace_id = ${ctx.workspaceId} AND (a.project_id IS NULL OR ${visibleProjects(db, ctx)})
      ${q.project ? db`AND a.project_id = ${q.project}` : db``} ${q.task ? db`AND a.task_id = ${q.task}` : db``}
      ${q.by ? db`AND a.actor_id = ${q.by}` : db``}
      ${q.before ? db`AND a.created_at < to_timestamp(${q.before / 1000})` : db``}
    ORDER BY a.created_at DESC LIMIT ${q.limit}`;
  const items = rows.map((r) => ({ ...r, at: Number(r.at) }));
  return json({ activity: items, next: items.length === q.limit ? items[items.length - 1].at : null });
});
