import type { Db } from "./db";
import { sql } from "./db";
import { reqCtx, log } from "./logger";

export type AuditInput = {
  workspaceId?: string | null;
  actor?: { id: string; email?: string | null } | null;
  action: string;
  targetType?: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
};

/**
 * Writes an immutable audit record. Uses the request context for ip / user agent / request id.
 * User-level security events (no workspaceId given, e.g. sign-in, 2FA changes) are recorded in every
 * workspace the user is an active member of, so each workspace's admins see them in their own log.
 */
export async function audit(db: Db | null, e: AuditInput) {
  const r = reqCtx();
  const q = db ?? sql();
  const actorId = e.actor?.id || null;
  const meta = q.json((e.metadata ?? {}) as never);
  try {
    if (e.workspaceId === undefined && actorId) {
      const rows = await q`
        INSERT INTO audit_events (workspace_id, actor_id, actor_email, action, target_type, target_id, ip, user_agent, request_id, metadata)
        SELECT m.workspace_id, ${actorId}, ${e.actor?.email ?? null}, ${e.action}, ${e.targetType ?? null}, ${e.targetId ?? null},
               ${r?.ip ?? null}, ${r?.userAgent?.slice(0, 300) ?? null}, ${r?.requestId ?? null}, ${meta}
        FROM workspace_members m WHERE m.user_id = ${actorId} AND m.status = 'active'
        RETURNING id`;
      if (rows.length) return;
    }
    await q`
      INSERT INTO audit_events (workspace_id, actor_id, actor_email, action, target_type, target_id, ip, user_agent, request_id, metadata)
      VALUES (${e.workspaceId ?? null}, ${actorId}, ${e.actor?.email ?? null}, ${e.action}, ${e.targetType ?? null},
              ${e.targetId ?? null}, ${r?.ip ?? null}, ${r?.userAgent?.slice(0, 300) ?? null}, ${r?.requestId ?? null}, ${meta})`;
  } catch (err) {
    // Never fail the user's request because of the audit sink; but make it loud.
    log.error({ err: (err as Error).message, action: e.action }, "audit write failed");
  }
}

/** Shorthand for workspace-scoped actions taken by the signed-in user. */
export function auditCtx(
  db: Db | null,
  ctx: { workspaceId: string; user: { id: string; email: string } },
  action: string,
  target?: { type: string; id?: string | null },
  metadata?: Record<string, unknown>,
) {
  return audit(db, { workspaceId: ctx.workspaceId, actor: { id: ctx.user.id, email: ctx.user.email }, action, targetType: target?.type, targetId: target?.id ?? null, metadata });
}
