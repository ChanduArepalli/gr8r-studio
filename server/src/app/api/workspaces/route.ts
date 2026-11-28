import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireAuth } from "@/lib/auth";
import { createWorkspace } from "@/lib/workspaces";

export const GET = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const rows = await sql()`
    SELECT w.id, w.name, w.url, w.color AS c, w.plan, w.brand, m.role,
           (SELECT count(*)::int FROM workspace_members x WHERE x.workspace_id = w.id AND x.status = 'active') AS member_count
    FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${a.user.id} AND m.status = 'active' ORDER BY m.joined_at`;
  return json({ workspaces: rows });
});

const Body = z.object({
  name: z.string().trim().min(1, "Name your workspace").max(80),
  url: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]?$/, "Use lowercase letters, numbers and dashes"),
  c: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

/** Creates a workspace owned by the caller (onboarding / "Create workspace"). */
export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const v = await body(req, Body);
  const id = await tx((t) => createWorkspace(t, a.user.id, { name: v.name, url: v.url, color: v.c }));
  return json({ id, name: v.name, url: v.url }, 201);
});
