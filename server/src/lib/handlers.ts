import type { NextRequest } from "next/server";
import { tx, type Tx } from "./db";
import { requireWorkspace, type Ctx, type Role } from "./access";
import { publish } from "./realtime";

/**
 * Runs `fn` inside a transaction with the caller's workspace context. For writes, a change signal
 * is published after commit so other clients in the workspace refresh in real time.
 */
export async function withCtx<T>(req: NextRequest, fn: (t: Tx, ctx: Ctx) => Promise<T>, min: Role = "guest") {
  const ctx = await requireWorkspace(req, min);
  const out = await tx((t) => fn(t, ctx));
  if (req.method !== "GET") void notifyChange(ctx, [req.nextUrl.pathname.split("/")[2] ?? "data"]);
  return out;
}

export function notifyChange(ctx: Ctx, kinds: string[]) {
  return publish({ ws: ctx.workspaceId, by: ctx.user.id, sid: ctx.sessionId, kinds }).catch(() => {});
}
