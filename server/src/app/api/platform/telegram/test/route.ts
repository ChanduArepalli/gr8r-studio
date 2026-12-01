import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { platform, requireSuperAdmin, saveSettings, settingsChanged } from "@/lib/platform";
import { rateLimit } from "@/lib/auth";
import { botConfig, tg } from "@/lib/telegram";

/**
 * Checks the Telegram bot (getMe). With no body it tests the saved token and stores the bot's
 * @username; { token, apiUrl } tests unsaved values. A webhook left on the bot by another system is
 * removed, because the portal receives updates by polling.
 */
export const POST = route(async (req: NextRequest) => {
  const a = await requireSuperAdmin(req);
  await rateLimit(`tgtest:${a.user.id}`, 20, 10 * 60_000);
  const v = await body(req, z.object({ token: z.string().regex(/^\d{5,16}:[A-Za-z0-9_-]{30,64}$/, "That doesn't look like a bot token from @BotFather").optional(), apiUrl: z.union([z.string().url(), z.literal("")]).optional() }));
  const saved = await botConfig();
  const opts = { token: v.token ?? saved.token, base: v.apiUrl ?? saved.base };
  if (!opts.token) return json({ ok: false, error: "Enter the bot token from @BotFather first" }, 400);
  const me = await tg<{ id: number; username: string; first_name: string; can_join_groups?: boolean }>("getMe", {}, opts);
  if (!me.ok || !me.result) return json({ ok: false, error: me.description ?? "Telegram didn't accept the token" }, 502);
  let webhookRemoved = false;
  const wh = await tg<{ url: string }>("getWebhookInfo", {}, opts);
  if (wh.ok && wh.result?.url) webhookRemoved = (await tg("deleteWebhook", { drop_pending_updates: false }, opts)).ok;
  if (!v.token) {
    const cur = (await platform(sql(), true)).settings.integrations.telegram;
    if (cur.username !== me.result.username) {
      await tx((t) => saveSettings(t, "integrations", { telegram: { ...cur, username: me.result!.username } }, {}, a.user.id));
      await settingsChanged();
    }
  }
  return json({ ok: true, username: me.result.username, name: me.result.first_name, canJoinGroups: me.result.can_join_groups ?? null, webhookRemoved });
});
