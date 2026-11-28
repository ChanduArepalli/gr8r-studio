import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { loadTask } from "@/lib/model";
import { putTask } from "@/lib/domain";
import { current } from "@/lib/resources";
import { notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string; sid: string }>;
type Sub = { id: string } & Record<string, unknown>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id, sid } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => {
    const cur = await current(t, ctx, "task", id);
    const subs = cur.subtasks as Sub[];
    if (!subs.some((s) => s.id === sid)) throw notFound("Subtask");
    await putTask(t, ctx, { ...cur, subtasks: subs.map((s) => (s.id === sid ? { ...s, ...patch, id: sid } : s)) });
    return (await loadTask(t, ctx, id))!.subtasks.find((s) => s.id === sid);
  }));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id, sid } = await params;
  await withCtx(req, async (t, ctx) => {
    const cur = await current(t, ctx, "task", id);
    await putTask(t, ctx, { ...cur, subtasks: (cur.subtasks as Sub[]).filter((s) => s.id !== sid) });
  });
  return json({ ok: true });
});
