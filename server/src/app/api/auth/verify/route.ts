import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { consumeToken } from "@/lib/tokens";

export const POST = route(async (req: NextRequest) => {
  const { token } = await body(req, z.object({ token: z.string().min(10).max(200) }));
  await tx(async (t) => {
    const userId = await consumeToken(t, token, "verify");
    await t`UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${userId}`;
  });
  return json({ ok: true });
});
