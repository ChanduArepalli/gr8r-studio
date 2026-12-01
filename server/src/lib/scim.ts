/**
 * SCIM 2.0 (RFC 7643/7644) provisioning for Okta, Microsoft Entra ID, OneLogin, JumpCloud.
 * Users ⇄ workspace members, Groups ⇄ teams. Auth: per-workspace bearer tokens (hashed at rest).
 */
import type { NextRequest } from "next/server";
import { sql, type Db } from "./db";
import { sha256 } from "./crypto";
import { audit } from "./audit";
import { publicUrl } from "./sso";
import { publish } from "./realtime";

export const SCHEMA_USER = "urn:ietf:params:scim:schemas:core:2.0:User";
export const SCHEMA_GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
export const SCHEMA_LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
export const SCHEMA_ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
export const SCHEMA_PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";
export const SCHEMA_ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";

export class ScimError extends Error {
  constructor(public status: number, public detail: string, public scimType?: string) {
    super(detail);
  }
}

export function scimJson(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(status === 204 ? null : JSON.stringify(data), {
    status,
    headers: { "content-type": "application/scim+json; charset=utf-8", ...headers },
  });
}

/** Route wrapper: bearer auth → { workspaceId, tokenId }, SCIM-formatted errors. */
export function scimRoute<P>(fn: (req: NextRequest, s: { workspaceId: string; tokenId: string }, params: P) => Promise<Response>) {
  return async (req: NextRequest, ctx: { params: Promise<P> }) => {
    try {
      const h = req.headers.get("authorization") ?? "";
      if (!h.startsWith("Bearer ")) throw new ScimError(401, "Bearer token required");
      const [t] = await sql()<{ id: string; workspaceId: string }[]>`
        UPDATE scim_tokens SET last_used_at = now() WHERE token_hash = ${sha256(h.slice(7).trim())} AND revoked_at IS NULL
        RETURNING id, workspace_id`;
      if (!t) throw new ScimError(401, "Invalid or revoked token");
      return await fn(req, { workspaceId: t.workspaceId, tokenId: t.id }, await ctx.params);
    } catch (e) {
      if (e instanceof ScimError) return scimJson({ schemas: [SCHEMA_ERROR], status: String(e.status), detail: e.detail, ...(e.scimType ? { scimType: e.scimType } : {}) }, e.status);
      const pg = e as { code?: string };
      if (pg.code === "23505") return scimJson({ schemas: [SCHEMA_ERROR], status: "409", scimType: "uniqueness", detail: "Resource already exists" }, 409);
      if (e instanceof SyntaxError) return scimJson({ schemas: [SCHEMA_ERROR], status: "400", scimType: "invalidSyntax", detail: "Invalid JSON" }, 400);
      console.error("[scim]", e);
      return scimJson({ schemas: [SCHEMA_ERROR], status: "500", detail: "Internal error" }, 500);
    }
  };
}

/* ------------------------------------------------------------------ users */
export type ScimUserRow = {
  id: string; email: string; name: string; title: string; status: string; externalId: string | null;
  joinedAt: Date; updatedAt: Date; teamId: string | null; deletedAt: Date | null;
};

export function userQuery(db: Db, ws: string, where = db``) {
  return db<ScimUserRow[]>`
    SELECT u.id, u.email, u.name, u.title, m.status, m.external_id, m.joined_at, u.updated_at, m.team_id, u.deleted_at
    FROM workspace_members m JOIN users u ON u.id = m.user_id
    WHERE m.workspace_id = ${ws} ${where}`;
}

export function toScimUser(r: ScimUserRow) {
  const [given, ...rest] = r.name.split(" ");
  return {
    schemas: [SCHEMA_USER, SCHEMA_ENTERPRISE],
    id: r.id,
    externalId: r.externalId ?? undefined,
    userName: r.email,
    name: { formatted: r.name, givenName: given, familyName: rest.join(" ") || undefined },
    displayName: r.name,
    title: r.title,
    emails: [{ value: r.email, type: "work", primary: true }],
    active: r.status === "active" || r.status === "invited",
    groups: r.teamId ? [{ value: r.teamId, $ref: `${publicUrl()}/api/scim/v2/Groups/${r.teamId}` }] : [],
    meta: { resourceType: "User", created: r.joinedAt, lastModified: r.updatedAt, location: `${publicUrl()}/api/scim/v2/Users/${r.id}` },
  };
}

/** Very small SCIM filter parser: `attr eq "value"` joined by `and` (what IdPs actually send). */
export function parseFilter(f: string | null): { attr: string; value: string }[] {
  if (!f) return [];
  const parts = f.split(/\s+and\s+/i);
  return parts.map((p) => {
    const m = p.trim().match(/^([\w.:$]+(?:\[[^\]]*\])?(?:\.\w+)?)\s+eq\s+"((?:[^"\\]|\\.)*)"$/i);
    if (!m) throw new ScimError(400, `Unsupported filter: ${p}`, "invalidFilter");
    return { attr: m[1].toLowerCase(), value: m[2].replace(/\\"/g, '"') };
  });
}

export function nameFrom(body: Record<string, unknown>, fallback: string) {
  const n = (body.name ?? {}) as Record<string, string>;
  return String(body.displayName ?? n.formatted ?? [n.givenName, n.familyName].filter(Boolean).join(" ") ?? "").trim() || fallback;
}

export function emailFrom(body: Record<string, unknown>) {
  const emails = (body.emails ?? []) as { value: string; primary?: boolean }[];
  const primary = emails.find((e) => e.primary) ?? emails[0];
  return String(primary?.value ?? body.userName ?? "").trim().toLowerCase();
}

/** Applies active / profile changes to a provisioned member. */
export async function applyUser(db: Db, ws: string, userId: string, v: { name?: string; title?: string; active?: boolean; externalId?: string | null; email?: string }, tokenId: string) {
  if (v.name || v.title !== undefined) await db`UPDATE users SET name = coalesce(${v.name ?? null}, name), title = coalesce(${v.title ?? null}, title) WHERE id = ${userId}`;
  if (v.email) {
    const [clash] = await db`SELECT 1 FROM users WHERE email = ${v.email} AND id <> ${userId}`;
    if (clash) throw new ScimError(409, "Email already in use", "uniqueness");
    await db`UPDATE users SET email = ${v.email} WHERE id = ${userId}`;
  }
  if (v.externalId !== undefined) await db`UPDATE workspace_members SET external_id = ${v.externalId} WHERE workspace_id = ${ws} AND user_id = ${userId}`;
  if (v.active !== undefined) {
    const [m] = await db<{ status: string; role: string }[]>`SELECT status, role FROM workspace_members WHERE workspace_id = ${ws} AND user_id = ${userId}`;
    const next = v.active ? (m.status === "deactivated" ? "active" : m.status) : "deactivated";
    if (!v.active && m.role === "owner") throw new ScimError(400, "The workspace owner can't be deactivated via SCIM", "mutability");
    if (next !== m.status) {
      await db`UPDATE workspace_members SET status = ${next} WHERE workspace_id = ${ws} AND user_id = ${userId}`;
      if (next === "deactivated") await db`UPDATE tasks SET assignee_id = NULL WHERE workspace_id = ${ws} AND assignee_id = ${userId} AND status_category <> 'done'`;
      await audit(db, { workspaceId: ws, action: next === "deactivated" ? "member.deactivated" : "member.reactivated", targetType: "user", targetId: userId, metadata: { via: "scim", token: tokenId } });
    }
  }
  void publish({ ws, by: "scim", kinds: ["members"] });
}

/* ------------------------------------------------------------------ groups (teams) */
export async function groupOut(db: Db, ws: string, teamId: string) {
  const [t] = await db<{ id: string; name: string; externalId: string | null; createdAt: Date; updatedAt: Date }[]>`
    SELECT id, name, external_id, created_at, updated_at FROM teams WHERE id = ${teamId} AND workspace_id = ${ws}`;
  if (!t) return null;
  const members = await db<{ userId: string; email: string }[]>`
    SELECT m.user_id, u.email FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ${ws} AND m.team_id = ${teamId}`;
  return {
    schemas: [SCHEMA_GROUP],
    id: t.id,
    externalId: t.externalId ?? undefined,
    displayName: t.name,
    members: members.map((m) => ({ value: m.userId, display: m.email, $ref: `${publicUrl()}/api/scim/v2/Users/${m.userId}` })),
    meta: { resourceType: "Group", created: t.createdAt, lastModified: t.updatedAt, location: `${publicUrl()}/api/scim/v2/Groups/${t.id}` },
  };
}

export async function setGroupMembers(db: Db, ws: string, teamId: string, add: string[], remove: string[], replace?: string[]) {
  if (replace) {
    await db`UPDATE workspace_members SET team_id = NULL WHERE workspace_id = ${ws} AND team_id = ${teamId} AND user_id <> ALL(${replace}::text[])`;
    add = replace;
  }
  if (add.length) await db`UPDATE workspace_members SET team_id = ${teamId} WHERE workspace_id = ${ws} AND user_id = ANY(${add}::text[])`;
  if (remove.length) await db`UPDATE workspace_members SET team_id = NULL WHERE workspace_id = ${ws} AND team_id = ${teamId} AND user_id = ANY(${remove}::text[])`;
}

export const listResponse = (resources: unknown[], total: number, startIndex: number) => ({
  schemas: [SCHEMA_LIST], totalResults: total, startIndex, itemsPerPage: resources.length, Resources: resources,
});
