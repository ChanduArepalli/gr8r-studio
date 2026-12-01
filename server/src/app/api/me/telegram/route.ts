import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireAuth } from "@/lib/auth";
import { botConfig, tg } from "@/lib/telegram";
import { branding } from "@/lib/platform";

type Link = { chatId: string; username: string | null; firstName: string | null; linkedAt: Date; lastError: string | null };

/** Telegram status for the signed-in user (Settings → Notifications). */
export const GET = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const bot = await botConfig();
  const [l] = await sql()<Link[]>`SELECT chat_id::text AS chat_id, username, first_name, linked_at, last_error FROM telegram_links WHERE user_id = ${a.user.id}`;
  return json({
    available: bot.enabled && !!bot.token && !!bot.username, botUsername: bot.username || null,
    linked: !!l, username: l?.username ?? null, firstName: l?.firstName ?? null, linkedAt: l?.linkedAt ?? null, lastError: l?.lastError ?? null,
  });
});

/** Disconnects Telegram (and says goodbye in the chat, best effort). */
export const DELETE = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const [l] = await sql()<{ chatId: string }[]>`DELETE FROM telegram_links WHERE user_id = ${a.user.id} RETURNING chat_id::text AS chat_id`;
  if (l) {
    const { productName } = await branding();
    void tg("sendMessage", { chat_id: l.chatId, text: `Disconnected from ${productName}. You won't get notifications here any more.` });
  }
  return json({ linked: false });
});
