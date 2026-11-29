import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";

export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const workspaces = await sql()`
    SELECT w.id, w.name, w.url, w.plan, w.created_at,
           (SELECT u.email FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = w.id AND m.role = 'owner') AS owner,
           (SELECT count(*)::int FROM workspace_members m WHERE m.workspace_id = w.id AND m.status = 'active') AS members,
           (SELECT count(*)::int FROM projects p WHERE p.workspace_id = w.id) AS projects
    FROM workspaces w ORDER BY w.created_at LIMIT 500`;
  return json({ workspaces });
});
