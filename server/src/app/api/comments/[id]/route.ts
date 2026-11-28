import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { putComment, deleteComment } from "@/lib/domain";
import { notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string }>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const { text } = await body(req, z.object({ text: z.string().trim().min(1).max(20_000) }));
  return json(await withCtx(req, async (t, ctx) => {
    const [c] = await t`SELECT task_id, reactions FROM comments WHERE id = ${id}`;
    if (!c) throw notFound("Comment");
    await putComment(t, ctx, { id, task: c.taskId, text, re: c.reactions });
    const [out] = await t`SELECT id, body AS text, edited_at FROM comments WHERE id = ${id}`;
    return out;
  }));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => deleteComment(t, ctx, id));
  return noContent();
});
