import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { loadTask } from "@/lib/model";
import { putTask, deleteTask } from "@/lib/domain";
import { current, merge } from "@/lib/resources";
import { notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string }>;

export const GET = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const ctx = await requireWorkspace(req);
  const db = sql();
  const t = await loadTask(db, ctx, id);
  if (!t) throw notFound("Task");
  const comments = await db`SELECT id, author_id AS by, body AS text, reactions AS re, created_at, edited_at FROM comments
                            WHERE task_id = ${id} ORDER BY created_at`;
  const activity = await db`SELECT id, actor_id AS by, verb, extra, created_at FROM activity WHERE task_id = ${id}
                            ORDER BY created_at DESC LIMIT 100`;
  return json({ ...t, comments, activity });
});

/** Partial update. Send only the fields you want to change (SPA field names: status, assignee, due, ...). */
export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => {
    await putTask(t, ctx, merge(await current(t, ctx, "task", id), patch), { log: true });
    return loadTask(t, ctx, id);
  }));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => deleteTask(t, ctx, id));
  return noContent();
});
