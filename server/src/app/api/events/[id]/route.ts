import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { putEvent, deleteEvent } from "@/lib/domain";
import { current, merge } from "@/lib/resources";

type P = RouteCtx<{ id: string }>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => {
    await putEvent(t, ctx, merge(await current(t, ctx, "event", id), patch));
    return current(t, ctx, "event", id);
  }));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => deleteEvent(t, ctx, id));
  return noContent();
});
