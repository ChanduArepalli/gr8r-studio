import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireAuth } from "@/lib/auth";

/** 2FA status for the signed-in user, and which workspaces require it. */
export const GET = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const [u] = await sql()`SELECT totp_enabled_at, cardinality(recovery_codes) AS recovery_left FROM users WHERE id = ${a.user.id}`;
  const required = await sql()`
    SELECT w.id, w.name FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${a.user.id} AND m.status = 'active' AND (w.settings #>> '{security,require2fa}')::boolean`;
  return json({ enabled: !!u.totpEnabledAt, enabledAt: u.totpEnabledAt, recoveryCodesLeft: u.recoveryLeft, requiredBy: required });
});
