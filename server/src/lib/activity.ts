import type { Db } from "./db";
import type { Ctx } from "./access";

export async function logActivity(
  db: Db,
  ctx: Ctx,
  a: { verb: string; taskId?: string | null; projectId?: string | null; extra?: string; id?: string; at?: Date },
) {
  await db`
    INSERT INTO activity (id, workspace_id, actor_id, verb, task_id, project_id, extra, created_at)
    VALUES (coalesce(${a.id ?? null}, new_id('a')), ${ctx.workspaceId}, ${ctx.user.id}, ${a.verb},
            ${a.taskId ?? null}, ${a.projectId ?? null}, ${a.extra ?? ""}, coalesce(${a.at ?? null}::timestamptz, now()))
    ON CONFLICT (id) DO NOTHING`;
}

/** Notifies each recipient (never the actor) who is an active member of the workspace. */
export async function notify(
  db: Db,
  ctx: Ctx,
  recipients: (string | null | undefined)[],
  n: { type: "mention" | "assign" | "comment" | "update"; text: string; snippet?: string; taskId?: string | null; projectId?: string | null },
) {
  const ids = [...new Set(recipients.filter((x): x is string => !!x && x !== ctx.user.id))];
  if (!ids.length) return;
  await db`
    INSERT INTO notifications (workspace_id, user_id, actor_id, type, task_id, project_id, text, snippet)
    SELECT ${ctx.workspaceId}, m.user_id, ${ctx.user.id}, ${n.type}, ${n.taskId ?? null}, ${n.projectId ?? null},
           ${n.text}, ${(n.snippet ?? "").slice(0, 280)}
    FROM workspace_members m
    WHERE m.workspace_id = ${ctx.workspaceId} AND m.status = 'active' AND m.user_id IN ${db(ids)}`;
}

/** Resolves "@Full Name" mentions in comment text to member ids. */
export async function mentionedUserIds(db: Db, workspaceId: string, text: string): Promise<string[]> {
  if (!text.includes("@")) return [];
  const rows = await db<{ id: string; name: string }[]>`
    SELECT u.id, u.name FROM workspace_members m JOIN users u ON u.id = m.user_id
    WHERE m.workspace_id = ${workspaceId}`;
  const lower = text.toLowerCase();
  return rows.filter((u) => lower.includes("@" + u.name.toLowerCase())).map((u) => u.id);
}
