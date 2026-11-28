import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { json, query, route } from "@/lib/http";
import { requireWorkspace, visibleProjects } from "@/lib/access";

const Q = z.object({ q: z.string().trim().min(1).max(200), limit: z.coerce.number().int().min(1).max(50).default(20) });

/** Ranked search across tasks (full-text + fuzzy title), projects, people and files. */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const { q, limit } = query(req, Q);
  const db = sql();
  const like = `%${q.replace(/[%_\\]/g, (c) => "\\" + c)}%`;
  const vis = visibleProjects(db, ctx);
  const [tasks, projects, people, files, comments] = await Promise.all([
    db`SELECT t.id, t.key, t.title, t.status, t.project_id AS project,
              ts_rank(t.search, websearch_to_tsquery('simple', ${q})) + similarity(t.title, ${q}) AS score
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE ${vis} AND t.archived_at IS NULL
         AND (t.search @@ websearch_to_tsquery('simple', ${q}) OR t.title ILIKE ${like} OR t.key ILIKE ${like} OR similarity(t.title, ${q}) > 0.3)
       ORDER BY score DESC, t.updated_at DESC LIMIT ${limit}`,
    db`SELECT p.id, p.key, p.name, p.icon, p.color FROM projects p
       WHERE ${vis} AND p.archived_at IS NULL AND (p.name ILIKE ${like} OR p.key ILIKE ${like} OR p.description ILIKE ${like})
       ORDER BY similarity(p.name, ${q}) DESC LIMIT ${limit}`,
    db`SELECT u.id, u.name, u.email, u.title, u.color AS c FROM workspace_members m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = ${ctx.workspaceId} AND (u.name ILIKE ${like} OR u.email ILIKE ${like} OR u.title ILIKE ${like})
       ORDER BY similarity(u.name, ${q}) DESC LIMIT ${limit}`,
    db`SELECT f.id, f.name, f.kind AS type, f.project_id AS project, f.task_id AS task FROM files f
       LEFT JOIN projects p ON p.id = f.project_id
       WHERE f.workspace_id = ${ctx.workspaceId} AND (f.project_id IS NULL OR ${vis}) AND f.name ILIKE ${like}
       ORDER BY f.created_at DESC LIMIT ${limit}`,
    db`SELECT c.id, c.task_id AS task, c.author_id AS by, left(c.body, 200) AS text FROM comments c
       JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = t.project_id
       WHERE ${vis} AND c.body ILIKE ${like} ORDER BY c.created_at DESC LIMIT ${limit}`,
  ]);
  return json({ q, tasks, projects, people, files, comments });
});
