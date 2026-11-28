import type { NextRequest } from "next/server";
import { sql, type Db } from "./db";
import { requireAuth, type Auth } from "./auth";
import { ApiError, forbidden, notFound, badRequest } from "./errors";

export type Role = "owner" | "admin" | "member" | "guest";
const RANK: Record<Role, number> = { guest: 1, member: 2, admin: 3, owner: 4 };

export type Ctx = Auth & { workspaceId: string; role: Role };

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const atLeast = (role: Role, min: Role) => RANK[role] >= RANK[min];

/**
 * Resolves the active workspace: `x-workspace-id` header, then `?workspace=` (id or url slug),
 * then the user's earliest-joined active workspace.
 */
export async function requireWorkspace(req: NextRequest, min: Role = "guest"): Promise<Ctx> {
  const auth = await requireAuth(req);
  const hint = req.headers.get("x-workspace-id") || req.nextUrl.searchParams.get("workspace");
  const ctx = await workspaceCtx(auth, hint);
  if (!atLeast(ctx.role, min)) throw forbidden(`Requires the ${min} role or higher`);
  return ctx;
}

export async function workspaceCtx(auth: Auth, hint: string | null): Promise<Ctx> {
  const db = sql();
  type R = { workspaceId: string; role: Role };
  let rows: R[];
  if (hint) {
    if (!ID_RE.test(hint)) throw badRequest("Invalid workspace");
    rows = await db<R[]>`
      SELECT m.workspace_id, m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = ${auth.user.id} AND m.status = 'active' AND (w.id = ${hint} OR w.url = ${hint})`;
    if (!rows.length) throw forbidden("You are not a member of this workspace");
  } else {
    rows = await db<R[]>`
      SELECT workspace_id, role FROM workspace_members
      WHERE user_id = ${auth.user.id} AND status = 'active' ORDER BY joined_at LIMIT 1`;
    if (!rows.length) throw new ApiError(409, "no_workspace", "Create a workspace to get started");
  }
  const ctx = { ...auth, workspaceId: rows[0].workspaceId, role: rows[0].role };
  await enforcePolicies(ctx);
  return ctx;
}

/** Workspace security policy: members must have 2FA on when the workspace requires it. */
async function enforcePolicies(ctx: Ctx) {
  const [p] = await sql()<{ require2fa: boolean | null; hasTotp: boolean }[]>`
    SELECT (w.settings #>> '{security,require2fa}')::boolean AS require2fa,
           (SELECT totp_enabled_at IS NOT NULL FROM users WHERE id = ${ctx.user.id}) AS has_totp
    FROM workspaces w WHERE w.id = ${ctx.workspaceId}`;
  if (p?.require2fa && !p.hasTotp)
    throw new ApiError(403, "mfa_enrollment_required", "This workspace requires two-factor authentication. Set it up to continue.");
}

/** SQL predicate on alias `p` (projects) limiting rows to projects the caller may see. */
export function visibleProjects(db: Db, ctx: Ctx) {
  if (atLeast(ctx.role, "admin")) return db`p.workspace_id = ${ctx.workspaceId}`;
  if (ctx.role === "guest")
    return db`p.workspace_id = ${ctx.workspaceId}
      AND EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ${ctx.user.id})`;
  return db`p.workspace_id = ${ctx.workspaceId} AND (NOT p.is_private
      OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ${ctx.user.id}))`;
}

export async function assertProjectAccess(db: Db, ctx: Ctx, projectId: string, write = false) {
  if (!ID_RE.test(projectId)) throw notFound("Project");
  const rows = await db`SELECT 1 FROM projects p WHERE p.id = ${projectId} AND ${visibleProjects(db, ctx)}`;
  if (!rows.length) throw notFound("Project");
  if (write) assertWriter(ctx);
}

export async function taskProject(db: Db, ctx: Ctx, taskId: string, write = false): Promise<string> {
  if (!ID_RE.test(taskId)) throw notFound("Task");
  const rows = await db<{ projectId: string }[]>`
    SELECT t.project_id FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE t.id = ${taskId} AND ${visibleProjects(db, ctx)}`;
  if (!rows.length) throw notFound("Task");
  if (write) assertWriter(ctx);
  return rows[0].projectId;
}

export function assertWriter(ctx: Ctx) {
  if (ctx.role === "guest") throw forbidden("Guests have read-only access");
}

export function assertAdmin(ctx: Ctx) {
  if (!atLeast(ctx.role, "admin")) throw forbidden("Only workspace admins can do this");
}

export async function assertMembers(db: Db, workspaceId: string, userIds: (string | null | undefined)[]) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  const rows = await db`
    SELECT user_id FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id IN ${db(ids)}`;
  if (rows.length !== ids.length) throw badRequest("One or more people are not members of this workspace");
}
