/**
 * Telegram Bot API client for the platform bot (Admin console → Platform → Integrations → Telegram bot).
 * Used for personal notifications (users link their Telegram in Settings → Notifications) and for
 * Telegram group/channel connections. Updates are fetched by the worker with getUpdates, so no public
 * webhook URL is needed (works behind NAT and on Docker Desktop).
 */
import { platform, secret } from "./platform";
import type { Db } from "./db";

export type TgResult<T = unknown> = { ok: boolean; result?: T; description?: string; error_code?: number };

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export async function botConfig(db?: Db) {
  const cfg = (await platform(db)).settings.integrations.telegram;
  const token = await secret("integrations", "telegramBotToken");
  return { ...cfg, token, base: (cfg.apiUrl || "https://api.telegram.org").replace(/\/$/, "") };
}

/** Calls a Bot API method. Never throws; the token is never included in errors. */
export async function tg<T = unknown>(method: string, params: Record<string, unknown> = {}, opts: { token?: string; base?: string; timeoutMs?: number; db?: Db } = {}): Promise<TgResult<T>> {
  const c = opts.token ? { token: opts.token, base: (opts.base || "https://api.telegram.org").replace(/\/$/, "") } : await botConfig(opts.db);
  if (!c.token) return { ok: false, description: "Telegram bot token is not set" };
  try {
    const res = await fetch(`${c.base}/bot${c.token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(params), signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    const data = (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))) as TgResult<T>;
    return data.ok ? data : { ok: false, description: data.description ?? `HTTP ${res.status}`, error_code: data.error_code ?? res.status };
  } catch (e) {
    return { ok: false, description: (e as Error).message.replaceAll(c.token, "***") };
  }
}

/** Inline "Open" button only for public https links (Telegram rejects localhost/http buttons). */
export function openButton(url: string | null | undefined, label = "Open task") {
  return url && /^https:\/\/(?!localhost|127\.)/.test(url) ? { reply_markup: { inline_keyboard: [[{ text: label, url }]] } } : {};
}

export async function sendTo(chatId: string | number, html: string, extra: Record<string, unknown> = {}, db?: Db) {
  return tg("sendMessage", { chat_id: chatId, text: html.slice(0, 4000), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra }, { db });
}
