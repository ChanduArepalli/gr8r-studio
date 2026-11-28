import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { putTeam } from "@/lib/domain";
import { current, genId } from "@/lib/resources";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const teams = await sql()`
    SELECT t.id, t.name, t.icon, t.color AS c, t.description AS desc,
           (SELECT count(*)::int FROM workspace_members m WHERE m.team_id = t.id AND m.status = 'active') AS member_count,
           (SELECT count(*)::int FROM projects p WHERE p.team_id = t.id AND p.archived_at IS NULL) AS project_count
    FROM teams t WHERE t.workspace_id = ${ctx.workspaceId} ORDER BY t.created_at`;
  return json({ teams });
});

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.record(z.string(), z.unknown()));
  const team = await withCtx(req, async (t, ctx) => {
    const id = await putTeam(t, ctx, { ...v, id: typeof v.id === "string" ? v.id : genId("tm") });
    return current(t, ctx, "team", id);
  });
  return json(team, 201);
});
