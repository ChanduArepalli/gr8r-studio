import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { putTeam, deleteTeam } from "@/lib/domain";
import { current, merge } from "@/lib/resources";

type P = RouteCtx<{ id: string }>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  return json(await withCtx(req, async (t, ctx) => {
    await putTeam(t, ctx, merge(await current(t, ctx, "team", id), patch));
    return current(t, ctx, "team", id);
  }));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => deleteTeam(t, ctx, id));
  return noContent();
});
