import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { createLinkCode } from "@/lib/telegram-bot";

/** One-time deep link (valid 15 minutes) that opens the bot and links this account on "Start". */
export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`tglink:${a.user.id}`, 10, 10 * 60_000);
  const r = await createLinkCode(sql(), a.user.id);
  if (!r) throw new ApiError(409, "telegram_unavailable", "Telegram notifications aren't set up on this installation yet");
  return json({ url: r.url, expiresInMinutes: r.expiresInMinutes });
});
