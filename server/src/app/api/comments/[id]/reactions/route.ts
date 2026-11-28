import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { putComment } from "@/lib/domain";
import { notFound } from "@/lib/errors";

/** Toggles the caller's reaction: { emoji: "👍" } */
export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const { emoji } = await body(req, z.object({ emoji: z.string().min(1).max(16) }));
  return json(await withCtx(req, async (t, ctx) => {
    const [c] = await t<{ taskId: string; body: string; reactions: Record<string, string[]> }[]>`
      SELECT task_id, body, reactions FROM comments WHERE id = ${id}`;
    if (!c) throw notFound("Comment");
    const list = c.reactions[emoji] ?? [];
    const re = { ...c.reactions, [emoji]: list.includes(ctx.user.id) ? list.filter((u) => u !== ctx.user.id) : [...list, ctx.user.id] };
    await putComment(t, ctx, { id, task: c.taskId, text: c.body, re });
    const [out] = await t`SELECT reactions AS re FROM comments WHERE id = ${id}`;
    return out;
  }));
});
