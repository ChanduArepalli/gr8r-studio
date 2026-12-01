import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { loadTask, loadTasks } from "@/lib/model";
import { doneStatus, openStatus, putTask, workspaceStatuses } from "@/lib/domain";
import { current, genId } from "@/lib/resources";
import { notFound } from "@/lib/errors";

/** Direct sub-tasks of a task (each is a full task; they can have sub-tasks of their own, up to 5 levels). */
export const GET = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  return json(await withCtx(req, async (t, ctx) => {
    if (!(await loadTask(t, ctx, id))) throw notFound("Task");
    return loadTasks(t, ctx, t`AND t.parent_id = ${id}`);
  }));
});

const SubIn = z.object({
  title: z.string().trim().min(1).max(300),
  done: z.boolean().optional(), // legacy checklist clients
  status: z.string().max(40).optional(), // a workspace status id
  priority: z.enum(["urgent", "high", "medium", "low", "none"]).optional(),
  assignee: z.string().nullable().optional(),
  due: z.string().nullable().optional(),
  desc: z.string().max(200_000).optional(),
});

/** Creates a sub-task under :id (same project). */
export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const v = await body(req, SubIn);
  return json(await withCtx(req, async (t, ctx) => {
    const parent = await current(t, ctx, "task", id);
    const sid = genId("t");
    const { done, ...rest } = v;
    const sts = await workspaceStatuses(t, ctx.workspaceId);
    const status = v.status ?? (done ? doneStatus(sts) : openStatus(sts)).id;
    await putTask(t, ctx, { ...rest, id: sid, project: parent.project, parent: id, status }, { log: true });
    return loadTask(t, ctx, sid);
  }), 201);
});
