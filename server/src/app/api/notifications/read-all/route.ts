import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";

export const POST = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const r = await sql()`UPDATE notifications SET read_at = now()
                        WHERE user_id = ${ctx.user.id} AND workspace_id = ${ctx.workspaceId} AND read_at IS NULL RETURNING id`;
  return json({ updated: r.length });
});
