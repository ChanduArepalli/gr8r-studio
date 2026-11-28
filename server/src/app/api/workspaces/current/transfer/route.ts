import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { transferOwnership, zId } from "@/lib/domain";

export const POST = route(async (req: NextRequest) => {
  const { userId } = await body(req, z.object({ userId: zId }));
  await withCtx(req, (t, ctx) => transferOwnership(t, ctx, userId), "owner");
  return json({ ok: true });
});
