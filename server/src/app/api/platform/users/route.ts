import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";

export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  const like = `%${q.replace(/[%_\\]/g, (c) => "\\" + c)}%`;
  const db = sql();
  const users = await db`
    SELECT u.id, u.name, u.email, u.is_super_admin, u.totp_enabled_at IS NOT NULL AS two_factor, u.last_seen_at, u.created_at,
           (SELECT count(*)::int FROM workspace_members m WHERE m.user_id = u.id AND m.status = 'active') AS workspaces
    FROM users u WHERE u.deleted_at IS NULL ${q ? db`AND (u.name ILIKE ${like} OR u.email ILIKE ${like})` : db``}
    ORDER BY u.is_super_admin DESC, u.created_at LIMIT 200`;
  return json({ users });
});
