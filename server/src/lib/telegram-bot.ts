/**
 * Telegram account linking and bot commands (worker job "telegram-updates", polling getUpdates):
 *   /start <code>  link the Telegram account to the portal user who created the one-time code
 *   /stop          unlink (no more personal notifications)
 *   /chatid        reply with this chat's ID (and topic ID) for a Telegram group/channel connection
 */
import { randomBytes } from "node:crypto";
import type { Db } from "./db";
import { sha256 } from "./crypto";
import { branding } from "./platform";
import { botConfig, esc, tg } from "./telegram";

const CODE_TTL_MIN = 15;

/** Creates a one-time link code and the deep link that opens the bot with it. */
export async function createLinkCode(db: Db, userId: string) {
  const bot = await botConfig(db);
  if (!bot.enabled || !bot.token || !bot.username) return null;
  const code = randomBytes(18).toString("base64url"); // 24 chars, allowed in start parameters
  await db`DELETE FROM telegram_link_codes WHERE user_id = ${userId} OR expires_at < now()`;
  await db`INSERT INTO telegram_link_codes (code_hash, user_id, expires_at) VALUES (${sha256(code)}, ${userId}, now() + ${CODE_TTL_MIN + " minutes"}::interval)`;
  return { url: `https://t.me/${bot.username}?start=${code}`, code, expiresInMinutes: CODE_TTL_MIN };
}

type Msg = { message_id: number; message_thread_id?: number; chat: { id: number; type: string; title?: string }; from?: { id: number; username?: string; first_name?: string }; text?: string };
type Update = { update_id: number; message?: Msg; channel_post?: Msg };

async function reply(db: Db, m: Msg, html: string) {
  await tg("sendMessage", { chat_id: m.chat.id, text: html, parse_mode: "HTML", ...(m.message_thread_id ? { message_thread_id: m.message_thread_id } : {}), link_preview_options: { is_disabled: true } }, { db });
}

async function handle(db: Db, m: Msg, productName: string) {
  const text = (m.text ?? "").trim();
  const [cmdRaw, arg = ""] = text.split(/\s+/, 2);
  const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, ""); // /start@MyBot → /start

  if (cmd === "/chatid") {
    return reply(db, m, `Chat ID: <code>${m.chat.id}</code>${m.message_thread_id ? `\nTopic ID: <code>${m.message_thread_id}</code>` : ""}\nUse it for a Telegram connection in ${esc(productName)} → Admin → Platform → Integrations.`);
  }
  if (m.chat.type !== "private") return; // personal commands only in a private chat

  if (cmd === "/start") {
    if (!arg) return reply(db, m, `Hi! To get your ${esc(productName)} notifications here, open <b>Settings → Notifications</b> in ${esc(productName)} and choose <b>Connect Telegram</b>.`);
    const [c] = await db<{ userId: string }[]>`DELETE FROM telegram_link_codes WHERE code_hash = ${sha256(arg)} AND expires_at > now() RETURNING user_id`;
    if (!c) return reply(db, m, "This link has expired or was already used. Open Settings → Notifications and choose <b>Connect Telegram</b> again.");
    const [u] = await db<{ name: string }[]>`SELECT name FROM users WHERE id = ${c.userId} AND deleted_at IS NULL`;
    if (!u) return;
    await db`DELETE FROM telegram_links WHERE chat_id = ${m.chat.id} AND user_id <> ${c.userId}`; // one portal account per Telegram account
    await db`
      INSERT INTO telegram_links (user_id, chat_id, username, first_name) VALUES (${c.userId}, ${m.chat.id}, ${m.from?.username ?? null}, ${m.from?.first_name ?? null})
      ON CONFLICT (user_id) DO UPDATE SET chat_id = excluded.chat_id, username = excluded.username, first_name = excluded.first_name, linked_at = now(), last_error = NULL`;
    return reply(db, m, `✅ Connected to <b>${esc(productName)}</b> as ${esc(u.name)}.\nYou'll get your assignments, mentions, comments and due-date reminders here. Choose which ones in Settings → Notifications.\nSend /stop to disconnect.`);
  }
  if (cmd === "/stop") {
    const r = await db`DELETE FROM telegram_links WHERE chat_id = ${m.chat.id} RETURNING user_id`;
    return reply(db, m, r.length ? `Disconnected. You won't get ${esc(productName)} notifications here any more.` : "This Telegram account isn't connected.");
  }
  return reply(db, m, `I send your ${esc(productName)} notifications. Commands: /stop to disconnect, /chatid to show this chat's ID.`);
}

/** Polls getUpdates from the stored offset and handles each update. Returns the new state. */
export async function processUpdates(db: Db, state: { offset?: number; bot?: string }) {
  const bot = await botConfig(db);
  if (!bot.token) return { offset: 0, bot: "", updates: 0 };
  const botId = bot.token.split(":")[0];
  const offset = state.bot === botId ? (state.offset ?? 0) : 0; // a different bot has its own update ids
  const r = await tg<Update[]>("getUpdates", { offset, timeout: 0, limit: 100, allowed_updates: ["message", "channel_post"] }, { db });
  if (!r.ok) throw new Error(`getUpdates: ${r.description}`);
  const { productName } = await branding();
  let next = offset;
  for (const u of r.result ?? []) {
    next = Math.max(next, u.update_id + 1);
    const m = u.message ?? u.channel_post;
    if (m?.text) await handle(db, m, productName).catch(() => {});
  }
  return { offset: next, bot: botId, updates: r.result?.length ?? 0 };
}
