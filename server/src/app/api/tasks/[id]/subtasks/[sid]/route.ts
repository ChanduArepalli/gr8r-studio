import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { loadTask } from "@/lib/model";
import { deleteTask, doneStatus, openStatus, putTask, workspaceStatuses } from "@/lib/domain";
import { notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string; sid: string }>;

async function child(t: Parameters<typeof loadTask>[0], ctx: Parameters<typeof loadTask>[1], id: string, sid: string) {
  const s = await loadTask(t, ctx, sid);
  if (!s || s.parent !== id) throw notFound("Sub-task");
  return s;
}

/** Updates a sub-task (any task field; `done: true/false` is accepted from older clients). */
export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id, sid } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => {
    const cur = await child(t, ctx, id, sid);
    const { done, ...rest } = patch as { done?: boolean } & Record<string, unknown>;
    let status = (rest.status as string | undefined) ?? cur.status;
    if (typeof done === "boolean" && rest.status === undefined) { // legacy checklist clients
      const sts = await workspaceStatuses(t, ctx.workspaceId);
      const isDone = sts.find((s) => s.id === cur.status)?.category === "done";
      if (done && !isDone) status = doneStatus(sts).id;
      if (!done && isDone) status = openStatus(sts).id;
    }
    await putTask(t, ctx, { ...cur, ...rest, status, id: sid });
    return loadTask(t, ctx, sid);
  }));
});

/** Deletes a sub-task and its own sub-tasks. */
export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id, sid } = await params;
  await withCtx(req, async (t, ctx) => {
    await child(t, ctx, id, sid);
    await deleteTask(t, ctx, sid);
  });
  return json({ ok: true });
});
