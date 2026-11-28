import type { NextRequest } from "next/server";
import { sql, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { applyUser, emailFrom, nameFrom, scimJson, scimRoute, ScimError, SCHEMA_PATCH, toScimUser, userQuery } from "@/lib/scim";

type P = { id: string };
async function load(ws: string, id: string) {
  const [r] = await userQuery(sql(), ws, sql()`AND u.id = ${id} AND u.deleted_at IS NULL`);
  if (!r) throw new ScimError(404, `User ${id} not found`);
  return r;
}

export const GET = scimRoute<P>(async (_req, s, { id }) => scimJson(toScimUser(await load(s.workspaceId, id))));

/** Full replace. */
export const PUT = scimRoute<P>(async (req: NextRequest, s, { id }) => {
  const cur = await load(s.workspaceId, id);
  const b = (await req.json()) as Record<string, unknown>;
  await tx((t) => applyUser(t, s.workspaceId, id, {
    name: nameFrom(b, cur.name), title: b.title as string | undefined, active: b.active === undefined ? undefined : !!b.active,
    externalId: (b.externalId as string) ?? null, email: emailFrom(b) || undefined,
  }, s.tokenId));
  return scimJson(toScimUser(await load(s.workspaceId, id)));
});

/** PatchOp — handles Okta and Entra ID styles (path-based and value-object). */
export const PATCH = scimRoute<P>(async (req: NextRequest, s, { id }) => {
  const cur = await load(s.workspaceId, id);
  const b = (await req.json()) as { schemas?: string[]; Operations?: { op: string; path?: string; value?: unknown }[] };
  if (!b.Operations?.length || (b.schemas && !b.schemas.includes(SCHEMA_PATCH))) throw new ScimError(400, "Expected a PatchOp with Operations", "invalidSyntax");
  const v: Parameters<typeof applyUser>[3] = {};
  let given: string | undefined, family: string | undefined;
  const bool = (x: unknown) => (typeof x === "string" ? x.toLowerCase() === "true" : !!x);
  const set = (path: string, value: unknown) => {
    switch (path.toLowerCase()) {
      case "active": v.active = bool(value); break;
      case "displayname": case "name.formatted": v.name = String(value); break;
      case "name.givenname": given = String(value); break;
      case "name.familyname": family = String(value); break;
      case "title": v.title = String(value ?? ""); break;
      case "externalid": v.externalId = value == null ? null : String(value); break;
      case "username": case 'emails[type eq "work"].value': case "emails": v.email = String(Array.isArray(value) ? (value[0] as { value: string }).value : value).toLowerCase(); break;
      case "name": {
        const n = value as Record<string, string>;
        if (n.givenName) given = n.givenName;
        if (n.familyName) family = n.familyName;
        if (n.formatted) v.name = n.formatted;
        break;
      }
      default: /* ignore attributes we don't store (e.g. enterprise extension) */
    }
  };
  for (const op of b.Operations) {
    const kind = op.op.toLowerCase();
    if (kind === "remove") {
      if (op.path?.toLowerCase() === "externalid") v.externalId = null;
      continue;
    }
    if (kind !== "replace" && kind !== "add") throw new ScimError(400, `Unsupported op ${op.op}`, "invalidSyntax");
    if (op.path) set(op.path, op.value);
    else for (const [k, val] of Object.entries((op.value ?? {}) as Record<string, unknown>)) set(k, val);
  }
  if (given || family) {
    const [g0, ...f0] = cur.name.split(" ");
    v.name = [given ?? g0, family ?? f0.join(" ")].filter(Boolean).join(" ");
  }
  await tx((t) => applyUser(t, s.workspaceId, id, v, s.tokenId));
  return scimJson(toScimUser(await load(s.workspaceId, id)));
});

/** Deprovision: removes the person from this workspace (their account and authored content remain). */
export const DELETE = scimRoute<P>(async (_req, s, { id }) => {
  const cur = await load(s.workspaceId, id);
  await tx(async (t) => {
    const [m] = await t`SELECT role FROM workspace_members WHERE workspace_id = ${s.workspaceId} AND user_id = ${id}`;
    if (m.role === "owner") throw new ScimError(400, "The workspace owner can't be removed via SCIM", "mutability");
    await t`UPDATE tasks SET assignee_id = NULL WHERE workspace_id = ${s.workspaceId} AND assignee_id = ${id}`;
    await t`DELETE FROM project_members pm USING projects p WHERE pm.project_id = p.id AND p.workspace_id = ${s.workspaceId} AND pm.user_id = ${id}`;
    await t`DELETE FROM workspace_members WHERE workspace_id = ${s.workspaceId} AND user_id = ${id}`;
    await audit(t, { workspaceId: s.workspaceId, action: "member.deprovisioned", targetType: "user", targetId: id, metadata: { via: "scim", email: cur.email, token: s.tokenId } });
  });
  return scimJson(null, 204);
});
