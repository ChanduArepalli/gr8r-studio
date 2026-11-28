import type { NextRequest } from "next/server";
import { sql, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { groupOut, listResponse, parseFilter, scimJson, scimRoute, ScimError, setGroupMembers } from "@/lib/scim";

export const GET = scimRoute(async (req: NextRequest, s) => {
  const p = req.nextUrl.searchParams;
  const startIndex = Math.max(1, Number(p.get("startIndex") ?? 1));
  const count = Math.min(200, Math.max(0, Number(p.get("count") ?? 100)));
  const db = sql();
  let where = db``;
  for (const f of parseFilter(p.get("filter"))) {
    if (f.attr === "displayname") where = db`${where} AND name = ${f.value}`;
    else if (f.attr === "externalid") where = db`${where} AND external_id = ${f.value}`;
    else if (f.attr === "id") where = db`${where} AND id = ${f.value}`;
    else throw new ScimError(400, `Unsupported filter attribute ${f.attr}`, "invalidFilter");
  }
  const ids = await db<{ id: string }[]>`SELECT id FROM teams WHERE workspace_id = ${s.workspaceId} ${where} ORDER BY created_at`;
  const page = ids.slice(startIndex - 1, startIndex - 1 + count);
  const excluded = p.get("excludedAttributes")?.includes("members");
  const groups = await Promise.all(page.map(async (r) => {
    const g = (await groupOut(db, s.workspaceId, r.id))!;
    return excluded ? { ...g, members: undefined } : g;
  }));
  return scimJson(listResponse(groups, ids.length, startIndex));
});

export const POST = scimRoute(async (req: NextRequest, s) => {
  const b = (await req.json()) as { displayName?: string; externalId?: string; members?: { value: string }[] };
  if (!b.displayName) throw new ScimError(400, "displayName is required", "invalidValue");
  const id = await tx(async (t) => {
    const [g] = await t<{ id: string }[]>`
      INSERT INTO teams (workspace_id, name, external_id, icon, color, description)
      VALUES (${s.workspaceId}, ${b.displayName!.slice(0, 80)}, ${b.externalId ?? null}, 'users', '#8A867E', 'Provisioned by your identity provider')
      RETURNING id`;
    await setGroupMembers(t, s.workspaceId, g.id, (b.members ?? []).map((m) => m.value), []);
    await audit(t, { workspaceId: s.workspaceId, action: "team.provisioned", targetType: "team", targetId: g.id, metadata: { via: "scim", name: b.displayName } });
    return g.id;
  });
  const out = (await groupOut(sql(), s.workspaceId, id))!;
  return scimJson(out, 201, { location: out.meta.location });
});
