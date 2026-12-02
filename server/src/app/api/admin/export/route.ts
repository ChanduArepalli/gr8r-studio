import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { auditCtx } from "@/lib/audit";

export const runtime = "nodejs";

/**
 * Full workspace export as one JSON document (streamed, cursor-based so it scales to large workspaces).
 * Owner/admin only. File blobs are referenced by id; download them via /api/files/:id/download.
 */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req, "admin");
  const db = sql();
  const ws = ctx.workspaceId;
  await auditCtx(null, ctx, "workspace.exported", { type: "workspace", id: ws });
  const sections: [string, ReturnType<typeof db>][] = [
    ["members", db`SELECT u.id, u.email, u.name, u.title, m.role, m.status, m.team_id, m.joined_at FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ${ws} ORDER BY m.joined_at`],
    ["teams", db`SELECT id, name, icon, color, description, created_at FROM teams WHERE workspace_id = ${ws}`],
    ["labels", db`SELECT * FROM workspace_labels WHERE workspace_id = ${ws}`],
    ["assigners", db`SELECT * FROM workspace_assigners WHERE workspace_id = ${ws}`],
    ["statuses", db`SELECT * FROM workspace_statuses WHERE workspace_id = ${ws}`],
    ["projects", db`SELECT p.*, coalesce((SELECT array_agg(user_id) FROM project_members WHERE project_id = p.id), '{}') AS members FROM projects p WHERE workspace_id = ${ws}`],
    ["tasks", db`SELECT id, project_id, key, title, description, status, priority, assignee_id, assigned_by_user, assigned_by_option, assigned_at, created_by, start_date, due_date, estimate, recur, labels, deps, position, completed_at, archived_at, created_at, updated_at FROM tasks WHERE workspace_id = ${ws} ORDER BY created_at`],
    ["comments", db`SELECT c.id, c.task_id, c.author_id, c.body, c.reactions, c.created_at, c.edited_at FROM comments c JOIN tasks t ON t.id = c.task_id WHERE t.workspace_id = ${ws} ORDER BY c.created_at`],
    ["files", db`SELECT id, project_id, task_id, uploaded_by, name, kind, mime_type, size_bytes, sha256, created_at FROM files WHERE workspace_id = ${ws}`],
    ["events", db`SELECT id, project_id, title, date, time, created_at FROM events WHERE workspace_id = ${ws}`],
    ["activity", db`SELECT id, actor_id, verb, task_id, project_id, extra, created_at FROM activity WHERE workspace_id = ${ws} ORDER BY created_at`],
  ];
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(c) {
      const [w] = await db`SELECT id, name, url, plan, created_at FROM workspaces WHERE id = ${ws}`;
      c.enqueue(enc.encode(`{"format":"gr8r-export/v1","exportedAt":"${new Date().toISOString()}","workspace":${JSON.stringify(w)}`));
      for (const [name, q] of sections) {
        c.enqueue(enc.encode(`,"${name}":[`));
        let first = true;
        for await (const batch of q.cursor(500)) {
          c.enqueue(enc.encode(batch.map((r) => (first ? ((first = false), "") : ",") + JSON.stringify(r)).join("")));
        }
        c.enqueue(enc.encode("]"));
      }
      c.enqueue(enc.encode("}"));
      c.close();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="gr8r-${ws}-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
});
