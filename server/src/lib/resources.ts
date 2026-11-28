import { randomBytes } from "node:crypto";
import type { Db } from "./db";
import type { Ctx } from "./access";
import { notFound } from "./errors";
import { membersQuery, toMember, loadProject, loadTask } from "./model";

const ALPHA = "abcdefghijklmnopqrstuvwxyz0123456789";
export function genId(prefix: string) {
  const b = randomBytes(10);
  let s = prefix;
  for (const x of b) s += ALPHA[x % ALPHA.length];
  return s;
}

/** Current client-shaped record, used to merge PATCH bodies before re-validating the whole object. */
export async function current(db: Db, ctx: Ctx, kind: "member" | "team" | "project" | "task" | "event" | "view", id: string) {
  let row: Record<string, unknown> | null | undefined;
  switch (kind) {
    case "member":
      row = (await membersQuery(db, ctx.workspaceId)).map(toMember).find((m) => m.id === id);
      break;
    case "team":
      [row] = await db<Record<string, unknown>[]>`SELECT id, name, icon, color AS c, description AS desc FROM teams WHERE id = ${id} AND workspace_id = ${ctx.workspaceId}`;
      break;
    case "project":
      row = await loadProject(db, ctx, id);
      break;
    case "task":
      row = await loadTask(db, ctx, id);
      break;
    case "event":
      [row] = await db<Record<string, unknown>[]>`SELECT id, title, date, time, project_id AS project FROM events WHERE id = ${id} AND workspace_id = ${ctx.workspaceId}`;
      break;
    case "view":
      [row] = await db<Record<string, unknown>[]>`SELECT id, project_id AS project, name, type, filters FROM saved_views WHERE id = ${id} AND user_id = ${ctx.user.id}`;
      break;
  }
  if (!row) throw notFound(kind[0].toUpperCase() + kind.slice(1));
  return row;
}

/** Shallow merge that ignores attempts to change the id. */
export const merge = (cur: Record<string, unknown>, patch: Record<string, unknown>) => ({ ...cur, ...patch, id: cur.id });
