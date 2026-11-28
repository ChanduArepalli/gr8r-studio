import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireAuth } from "@/lib/auth";

export const GET = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const rows = await sql()`SELECT id, user_agent, ip::text AS ip, created_at, last_used_at, expires_at FROM sessions
                           WHERE user_id = ${a.user.id} AND revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC`;
  return json({ sessions: rows.map((r) => ({ ...r, current: r.id === a.sessionId })) });
});

/** Sign out of every other device. */
export const DELETE = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const r = await sql()`UPDATE sessions SET revoked_at = now() WHERE user_id = ${a.user.id} AND id <> ${a.sessionId} AND revoked_at IS NULL RETURNING id`;
  return json({ revoked: r.length });
});
