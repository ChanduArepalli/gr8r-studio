import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const db = sql();
  const unread = req.nextUrl.searchParams.get("unread") === "true";
  const rows = await db`
    SELECT id, type, actor_id AS by, task_id AS task, project_id AS project, text, snippet, read_at IS NOT NULL AS read,
           (extract(epoch FROM created_at) * 1000)::bigint AS at
    FROM notifications WHERE user_id = ${ctx.user.id} AND workspace_id = ${ctx.workspaceId}
      ${unread ? db`AND read_at IS NULL` : db``}
    ORDER BY created_at DESC LIMIT 200`;
  const [{ n }] = await db`SELECT count(*)::int AS n FROM notifications WHERE user_id = ${ctx.user.id} AND workspace_id = ${ctx.workspaceId} AND read_at IS NULL`;
  return json({ notifications: rows.map((r) => ({ ...r, at: Number(r.at) })), unread: n });
});
