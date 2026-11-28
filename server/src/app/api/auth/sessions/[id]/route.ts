import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { noContent, route, type RouteCtx } from "@/lib/http";
import { requireAuth } from "@/lib/auth";

export const DELETE = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const a = await requireAuth(req);
  const { id } = await params;
  await sql()`UPDATE sessions SET revoked_at = now() WHERE id = ${id} AND user_id = ${a.user.id}`;
  return noContent();
});
