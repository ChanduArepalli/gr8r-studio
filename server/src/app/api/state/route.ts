import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { loadState } from "@/lib/model";

export const dynamic = "force-dynamic";

/** Everything the SPA keeps in S.data for the active workspace, in its native shape. */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const state = await loadState(sql(), ctx, ctx.sessionId);
  return json(state, { headers: { "cache-control": "no-store" } });
});
