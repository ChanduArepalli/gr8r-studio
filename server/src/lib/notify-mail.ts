/**
 * Notification emails (worker job "notification-emails"): new assign / mention / comment notifications
 * are emailed to the recipient when their preference allows it (Settings → Notifications:
 * email_assign, email_mention, email_comment; defaults on / on / off).
 */
import type { Db } from "./db";
import { appUrl, sendTemplate } from "./mailer";

const PREF: Record<string, { pref: string; def: boolean; template: string }> = {
  assign: { pref: "email_assign", def: true, template: "notifications.task_assigned" },
  mention: { pref: "email_mention", def: true, template: "notifications.mentioned" },
  comment: { pref: "email_comment", def: false, template: "notifications.commented" },
};

type Row = {
  id: string; type: string; snippet: string; workspaceId: string; email: string; name: string; prefs: Record<string, unknown>;
  verified: boolean; actorName: string | null; taskId: string | null; taskKey: string | null; taskTitle: string | null; projectName: string | null;
};

export async function sendNotificationEmails(db: Db, limit = 200) {
  const rows = await db<Row[]>`
    SELECT n.id, n.type, n.snippet, n.workspace_id, u.email, u.name, u.notif_prefs AS prefs, u.email_verified_at IS NOT NULL AS verified,
           a.name AS actor_name, t.id AS task_id, t.key AS task_key, t.title AS task_title, p.name AS project_name
    FROM notifications n JOIN users u ON u.id = n.user_id
    LEFT JOIN users a ON a.id = n.actor_id LEFT JOIN tasks t ON t.id = n.task_id LEFT JOIN projects p ON p.id = n.project_id
    WHERE n.email_state IS NULL AND n.created_at > now() - interval '1 day'
    ORDER BY n.created_at LIMIT ${limit}`;
  let sent = 0, skipped = 0, failed = 0;
  for (const r of rows) {
    const m = PREF[r.type];
    const pref = m ? r.prefs?.[m.pref] : undefined;
    const wants = !!m && (typeof pref === "boolean" ? pref : m.def) && !!r.taskId;
    let state: "sent" | "skipped" | "failed" = "skipped";
    if (wants) {
      const res = await sendTemplate(m.template, r.email, {
        name: r.name, actorName: r.actorName ?? "Someone", taskKey: r.taskKey, taskTitle: r.taskTitle, projectName: r.projectName ?? "",
        details: r.type === "assign" && r.snippet !== r.taskTitle ? r.snippet : "", comment: r.snippet, link: `${appUrl()}/#task/${r.taskId}`,
      }, { db, workspaceId: r.workspaceId });
      state = res.status === "sent" || res.status === "logged" ? "sent" : res.status === "skipped" ? "skipped" : "failed";
    }
    await db`UPDATE notifications SET email_state = ${state} WHERE id = ${r.id}`;
    if (state === "sent") sent++; else if (state === "failed") failed++; else skipped++;
  }
  return { sent, skipped, failed };
}
