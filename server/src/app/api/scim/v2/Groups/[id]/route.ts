import type { NextRequest } from "next/server";
import { sql, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { groupOut, scimJson, scimRoute, ScimError, setGroupMembers } from "@/lib/scim";

type P = { id: string };
async function load(ws: string, id: string) {
  const g = await groupOut(sql(), ws, id);
  if (!g) throw new ScimError(404, `Group ${id} not found`);
  return g;
}

export const GET = scimRoute<P>(async (_r, s, { id }) => scimJson(await load(s.workspaceId, id)));

export const PUT = scimRoute<P>(async (req: NextRequest, s, { id }) => {
  await load(s.workspaceId, id);
  const b = (await req.json()) as { displayName?: string; externalId?: string; members?: { value: string }[] };
  await tx(async (t) => {
    if (b.displayName) await t`UPDATE teams SET name = ${b.displayName.slice(0, 80)}, external_id = ${b.externalId ?? null} WHERE id = ${id}`;
    await setGroupMembers(t, s.workspaceId, id, [], [], (b.members ?? []).map((m) => m.value));
  });
  return scimJson(await load(s.workspaceId, id));
});

export const PATCH = scimRoute<P>(async (req: NextRequest, s, { id }) => {
  await load(s.workspaceId, id);
  const b = (await req.json()) as { Operations?: { op: string; path?: string; value?: unknown }[] };
  await tx(async (t) => {
    for (const op of b.Operations ?? []) {
      const kind = op.op.toLowerCase();
      const path = op.path ?? "";
      const vals = (Array.isArray(op.value) ? op.value : op.value ? [op.value] : []) as { value: string }[];
      if (path.toLowerCase() === "members" || (!path && kind !== "replace")) {
        if (kind === "add") await setGroupMembers(t, s.workspaceId, id, vals.map((v) => v.value), []);
        else if (kind === "remove") await setGroupMembers(t, s.workspaceId, id, [], vals.length ? vals.map((v) => v.value) : (await t`SELECT user_id FROM workspace_members WHERE team_id = ${id}`).map((r) => r.userId));
        else if (kind === "replace") await setGroupMembers(t, s.workspaceId, id, [], [], vals.map((v) => v.value));
      } else if (/^members\[value eq "([^"]+)"\]$/i.test(path) && kind === "remove") {
        const uid = path.match(/"([^"]+)"/)![1];
        await setGroupMembers(t, s.workspaceId, id, [], [uid]);
      } else if (kind === "replace") {
        const v = (path ? { [path]: op.value } : (op.value as Record<string, unknown>)) ?? {};
        if (v.displayName) await t`UPDATE teams SET name = ${String(v.displayName).slice(0, 80)} WHERE id = ${id}`;
        if (v.externalId !== undefined) await t`UPDATE teams SET external_id = ${v.externalId as string} WHERE id = ${id}`;
      }
    }
  });
  return req.headers.get("prefer")?.includes("return=minimal") ? scimJson(null, 204) : scimJson(await load(s.workspaceId, id));
});

export const DELETE = scimRoute<P>(async (_r, s, { id }) => {
  await load(s.workspaceId, id);
  await tx(async (t) => {
    await t`DELETE FROM teams WHERE id = ${id} AND workspace_id = ${s.workspaceId}`;
    await audit(t, { workspaceId: s.workspaceId, action: "team.deprovisioned", targetType: "team", targetId: id, metadata: { via: "scim" } });
  });
  return scimJson(null, 204);
});
