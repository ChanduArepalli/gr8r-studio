import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { putMember, removeMember } from "@/lib/domain";
import { current, merge } from "@/lib/resources";

type P = RouteCtx<{ id: string }>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const patch = await body(req, z.record(z.string(), z.unknown()));
  delete patch.email; // email changes go through the account itself
  const m = await withCtx(req, async (t, ctx) => {
    await putMember(t, ctx, merge(await current(t, ctx, "member", id), patch));
    return current(t, ctx, "member", id);
  });
  return json(m);
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, (t, ctx) => removeMember(t, ctx, id));
  return noContent();
});
