import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { loadTask } from "@/lib/model";
import { putTask } from "@/lib/domain";
import { current, genId } from "@/lib/resources";

export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const v = await body(req, z.object({ title: z.string().trim().min(1).max(300), done: z.boolean().default(false), assignee: z.string().nullable().optional(), due: z.string().nullable().optional() }));
  return json(await withCtx(req, async (t, ctx) => {
    const cur = await current(t, ctx, "task", id);
    const subtasks = [...(cur.subtasks as object[]), { id: genId("s"), ...v }];
    await putTask(t, ctx, { ...cur, subtasks });
    return (await loadTask(t, ctx, id))!.subtasks;
  }), 201);
});
