import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route, type RouteCtx } from "@/lib/http";
import { assertProjectAccess, requireWorkspace } from "@/lib/access";
import { loadTasks } from "@/lib/model";

export const GET = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const ctx = await requireWorkspace(req);
  const db = sql();
  await assertProjectAccess(db, ctx, id);
  const archived = req.nextUrl.searchParams.get("archived") === "true";
  return json({ tasks: await loadTasks(db, ctx, db`AND t.project_id = ${id} AND ${archived ? db`t.archived_at IS NOT NULL` : db`t.archived_at IS NULL`}`) });
});
