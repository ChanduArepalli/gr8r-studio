import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { putNotification, deleteNotification } from "@/lib/domain";

type P = RouteCtx<{ id: string }>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const { read } = await body(req, z.object({ read: z.boolean() }));
  await withCtx(req, (t, ctx) => putNotification(t, ctx, { id, read }));
  return json({ id, read });
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => deleteNotification(t, ctx, id));
  return noContent();
});
