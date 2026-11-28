import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { loadProject } from "@/lib/model";
import { putProject, deleteProject } from "@/lib/domain";
import { current, merge } from "@/lib/resources";
import { notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string }>;

export const GET = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const ctx = await requireWorkspace(req);
  const p = await loadProject(sql(), ctx, id);
  if (!p) throw notFound("Project");
  return json(p);
});

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => {
    await putProject(t, ctx, merge(await current(t, ctx, "project", id), patch), { log: true });
    return loadProject(t, ctx, id);
  }));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => deleteProject(t, ctx, id));
  return noContent();
});
