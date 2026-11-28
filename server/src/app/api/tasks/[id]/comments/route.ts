import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { requireWorkspace, taskProject } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { putComment } from "@/lib/domain";
import { genId } from "@/lib/resources";

type P = RouteCtx<{ id: string }>;
const list = (id: string) => sql()`
  SELECT id, task_id AS task, author_id AS by, body AS text, reactions AS re, created_at, edited_at
  FROM comments WHERE task_id = ${id} ORDER BY created_at`;

export const GET = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const ctx = await requireWorkspace(req);
  await taskProject(sql(), ctx, id);
  return json({ comments: await list(id) });
});

/** Post a comment. Mention people with "@Full Name" — they receive a notification. */
export const POST = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const v = await body(req, z.object({ text: z.string().trim().min(1).max(20_000) }));
  const cid = await withCtx(req, (t, ctx) => putComment(t, ctx, { id: genId("c"), task: id, text: v.text }));
  const [c] = await sql()`SELECT id, task_id AS task, author_id AS by, body AS text, reactions AS re, created_at FROM comments WHERE id = ${cid}`;
  return json(c, 201);
});
