import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, query, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { loadTasks, loadTask } from "@/lib/model";
import { putTask } from "@/lib/domain";
import { genId } from "@/lib/resources";
import { listParam } from "@/lib/validators";

const Q = z.object({
  project: listParam,
  status: listParam,
  priority: listParam,
  assignee: listParam, // user ids, or "me", or "none"
  label: listParam,
  dueFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  overdue: z.enum(["true", "false"]).optional(),
  archived: z.enum(["true", "false", "all"]).default("false"),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
});

/** Filterable task list across every project the caller can see. */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const q = query(req, Q);
  const db = sql();
  const assignees = q.assignee?.map((a) => (a === "me" ? ctx.user.id : a));
  const where = db`
    ${q.project ? db`AND t.project_id IN ${db(q.project)}` : db``}
    ${q.status ? db`AND t.status = ANY(${q.status}::text[])` : db``}
    ${q.priority ? db`AND t.priority = ANY(${q.priority}::task_priority[])` : db``}
    ${assignees ? db`AND (t.assignee_id = ANY(${assignees.filter((a) => a !== "none")}::text[])
                      ${assignees.includes("none") ? db`OR t.assignee_id IS NULL` : db``})` : db``}
    ${q.label ? db`AND t.labels && ${q.label}::text[]` : db``}
    ${q.dueFrom ? db`AND t.due_date >= ${q.dueFrom}` : db``}
    ${q.dueTo ? db`AND t.due_date <= ${q.dueTo}` : db``}
    ${q.overdue === "true" ? db`AND t.status_category <> 'done' AND t.due_date < current_date` : db``}
    ${q.archived === "all" ? db`` : q.archived === "true" ? db`AND t.archived_at IS NOT NULL` : db`AND t.archived_at IS NULL`}
    ${q.q ? db`AND (t.search @@ websearch_to_tsquery('simple', ${q.q}) OR t.title ILIKE ${"%" + q.q + "%"})` : db``}`;
  return json({ tasks: await loadTasks(db, ctx, where, q.limit) });
});

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.record(z.string(), z.unknown()));
  const task = await withCtx(req, async (t, ctx) => {
    const id = await putTask(t, ctx, { ...v, id: typeof v.id === "string" ? v.id : genId("t") }, { log: true });
    return loadTask(t, ctx, id);
  });
  return json(task, 201);
});
