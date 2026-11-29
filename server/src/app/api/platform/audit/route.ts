import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";

/** Platform-level audit trail: settings, assets, super-admin grants, workspace deletions, erasures. */
export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const rows = await sql()`
    SELECT id, created_at, action, actor_email, target_type, target_id, host(ip) AS ip, metadata FROM audit_events
    WHERE workspace_id IS NULL AND (action LIKE 'platform.%' OR action IN ('workspace.deleted', 'user.erased'))
    ORDER BY id DESC LIMIT 200`;
  return json({ events: rows.map((r) => ({ ...r, id: Number(r.id) })) });
});
