/**
 * Notification delivery (worker job "notification-delivery"): new notifications are sent by email and,
 * for users who linked Telegram, to their Telegram — each channel following the user's own preferences
 * (Settings → Notifications):
 *   email:    email_assign, email_mention, email_comment            (defaults on / on / off)
 *   telegram: tg_assign, tg_mention, tg_comment, tg_due              (defaults on when linked)
 * Outbox columns: notifications.email_state / telegram_state (NULL = pending).
 */
import type { Db } from "./db";
import { appUrl, sendTemplate } from "./mailer";
import { botConfig, esc, openButton, sendTo } from "./telegram";
import { branding } from "./platform";

const EMAIL: Record<string, { pref: string; def: boolean; template: string }> = {
  assign: { pref: "email_assign", def: true, template: "notifications.task_assigned" },
  mention: { pref: "email_mention", def: true, template: "notifications.mentioned" },
  comment: { pref: "email_comment", def: false, template: "notifications.commented" },
};
const TG: Record<string, string> = { assign: "tg_assign", mention: "tg_mention", comment: "tg_comment", due: "tg_due" };

type Row = {
  id: string; type: string; text: string; snippet: string; extra: Record<string, unknown>; workspaceId: string; userId: string; email: string; name: string;
  prefs: Record<string, unknown>; emailState: string | null; telegramState: string | null; chatId: string | null;
  actorName: string | null; taskId: string | null; taskKey: string | null; taskTitle: string | null; projectName: string | null;
};
type State = "sent" | "skipped" | "failed";

const on = (prefs: Record<string, unknown>, key: string, def: boolean) => (typeof prefs?.[key] === "boolean" ? (prefs[key] as boolean) : def);

/** Telegram message (HTML) for a notification. */
function telegramText(r: Row, productName: string) {
  const task = r.taskKey ? `<b>${esc(r.taskKey)} · ${esc(r.taskTitle)}</b>` : "";
  const actor = `<b>${esc(r.actorName ?? "Someone")}</b>`;
  const quote = r.snippet ? `\n<blockquote>${esc(r.snippet.slice(0, 600))}</blockquote>` : "";
  switch (r.type) {
    case "assign": return `📌 ${actor} assigned you ${task}${r.projectName ? `\n<i>${esc(r.projectName)}</i>` : ""}${r.snippet && r.snippet !== r.taskTitle ? `\n${esc(r.snippet)}` : ""}`;
    case "mention": return `💬 ${actor} mentioned you on ${task}${quote}`;
    case "comment": return `🗨️ ${actor} commented on ${task}${quote}`;
    default: return `⏰ ${task} ${esc(r.text)}${r.projectName ? `\n<i>${esc(r.projectName)}</i>` : ""}\n<i>${esc(productName)}</i>`;
  }
}

export async function deliverNotifications(db: Db, limit = 200) {
  const rows = await db<Row[]>`
    SELECT n.id, n.type, n.text, n.snippet, n.extra, n.workspace_id, n.user_id, u.email, u.name, u.notif_prefs AS prefs,
           n.email_state, n.telegram_state, tl.chat_id::text AS chat_id,
           a.name AS actor_name, t.id AS task_id, t.key AS task_key, t.title AS task_title, p.name AS project_name
    FROM notifications n JOIN users u ON u.id = n.user_id
    LEFT JOIN telegram_links tl ON tl.user_id = n.user_id
    LEFT JOIN users a ON a.id = n.actor_id LEFT JOIN tasks t ON t.id = n.task_id LEFT JOIN projects p ON p.id = n.project_id
    WHERE (n.email_state IS NULL OR n.telegram_state IS NULL) AND n.created_at > now() - interval '1 day'
    ORDER BY n.created_at LIMIT ${limit}`;
  const stats = { email: 0, telegram: 0, skipped: 0, failed: 0 };
  if (!rows.length) return stats;
  const bot = await botConfig(db);
  const botOn = bot.enabled && !!bot.token;
  const { productName } = await branding();

  for (const r of rows) {
    const link = r.taskId ? `${appUrl()}/#task/${r.taskId}` : appUrl();

    // ---- email
    let email: State | null = null;
    if (r.emailState === null) {
      const m = EMAIL[r.type];
      email = "skipped";
      if (m && r.taskId && on(r.prefs, m.pref, m.def)) {
        const res = await sendTemplate(m.template, r.email, {
          name: r.name, actorName: r.actorName ?? "Someone", taskKey: r.taskKey, taskTitle: r.taskTitle, projectName: r.projectName ?? "",
          details: r.type === "assign" && r.snippet !== r.taskTitle ? r.snippet : "", comment: r.snippet, link,
        }, { db, workspaceId: r.workspaceId });
        email = res.status === "sent" || res.status === "logged" ? "sent" : res.status === "skipped" ? "skipped" : "failed";
      }
    }

    // ---- telegram
    let telegram: State | null = null;
    if (r.telegramState === null) {
      const kind = r.type === "update" && r.extra?.dueNotice ? "due" : r.type;
      telegram = "skipped";
      if (botOn && r.chatId && TG[kind] && on(r.prefs, TG[kind], true)) {
        const res = await sendTo(r.chatId, telegramText({ ...r, type: kind }, productName), openButton(link), db);
        telegram = res.ok ? "sent" : "failed";
        await db`UPDATE telegram_links SET last_error = ${res.ok ? null : (res.description ?? "failed").slice(0, 300)} WHERE user_id = ${r.userId}`;
      }
    }

    await db`UPDATE notifications SET email_state = coalesce(email_state, ${email}), telegram_state = coalesce(telegram_state, ${telegram}) WHERE id = ${r.id}`;
    if (email === "sent") stats.email++;
    if (telegram === "sent") stats.telegram++;
    if (email === "failed" || telegram === "failed") stats.failed++;
    if (email !== "sent" && telegram !== "sent") stats.skipped++;
  }
  return stats;
}
