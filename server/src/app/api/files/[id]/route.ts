import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { requireWorkspace, visibleProjects } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { toFile } from "@/lib/model";
import { putFile, deleteFile } from "@/lib/domain";
import { deleteBlob } from "@/lib/storage";
import { notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string }>;

async function one(ctx: Awaited<ReturnType<typeof requireWorkspace>>, id: string) {
  const db = sql();
  const [r] = await db`
    SELECT f.id, f.project_id, f.task_id, f.name, f.kind, f.size_label, f.size_bytes, f.uploaded_by, f.created_at, f.storage_key, f.mime_type
    FROM files f LEFT JOIN projects p ON p.id = f.project_id
    WHERE f.id = ${id} AND f.workspace_id = ${ctx.workspaceId} AND (f.project_id IS NULL OR ${visibleProjects(db, ctx)})`;
  if (!r) throw notFound("File");
  return toFile(r as never);
}

export const GET = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  return json(await one(await requireWorkspace(req), id));
});

/** Rename or (re)attach: { name?, task?, project? } */
export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const patch = await body(req, z.object({ name: z.string().optional(), task: z.string().nullable().optional(), project: z.string().nullable().optional() }));
  const ctx = await requireWorkspace(req);
  const cur = await one(ctx, id);
  await withCtx(req, (t, c) => putFile(t, c, { ...cur, ...patch, id }));
  return json(await one(ctx, id));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const key = await withCtx(req, (t, ctx) => deleteFile(t, ctx, id));
  if (key) await deleteBlob(key);
  return noContent();
});
