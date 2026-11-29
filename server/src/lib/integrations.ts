/**
 * Outbound integrations configured by super admins: Slack (incoming webhook) and generic webhooks.
 * Events are derived from the activity feed by the worker (scripts/worker.ts → "integrations" job).
 * Webhook requests are signed: X-Signature: sha256=<hex HMAC of the raw body with the webhook secret>.
 */
import { createHmac } from "node:crypto";
import type { Db } from "./db";
import { platform, secret, branding } from "./platform";

export type OutEvent = {
  id: string;            // activity id (idempotency key for receivers)
  cursorAt?: string;     // full-precision timestamp used as the delivery cursor (not sent)
  event: string;         // task.created | task.completed | task.moved | comment.created | project.created | file.added | activity
  at: string;
  workspace: { id: string; name: string };
  actor: { id: string | null; name: string | null; email: string | null };
  project: { id: string; key: string; name: string } | null;
  task: { id: string; key: string; title: string; url: string } | null;
  summary: string;
};

export const EVENTS = ["task.created", "task.completed", "task.moved", "comment.created", "project.created", "file.added", "activity"] as const;

export function eventFor(verb: string): (typeof EVENTS)[number] {
  switch (verb) {
    case "created": return "task.created";
    case "completed": return "task.completed";
    case "moved": return "task.moved";
    case "commented on": return "comment.created";
    case "created project": return "project.created";
    case "added a file to": return "file.added";
    default: return "activity";
  }
}

const matches = (events: string[], e: string) => events.includes("*") || events.includes(e);

async function post(db: Db, target: string, event: string, url: string, body: string, headers: Record<string, string>) {
  const started = Date.now();
  let status: number | null = null;
  let error: string | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(8000) });
      status = res.status;
      error = res.ok ? null : `HTTP ${res.status}`;
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) break; // don't retry client errors
    } catch (e) {
      error = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
  await db`INSERT INTO integration_deliveries (target, event, status, error, duration_ms) VALUES (${target}, ${event}, ${status}, ${error}, ${Date.now() - started})`;
  return { ok: !error, status, error };
}

export async function deliver(db: Db, e: OutEvent, only?: string) {
  const p = await platform(db);
  const cfg = p.settings.integrations;
  const results: { target: string; ok: boolean; status: number | null; error: string | null }[] = [];
  const brand = await branding();

  if ((!only || only === "slack") && (only === "slack" || (cfg.slackEnabled && matches(cfg.slackEvents, e.event)))) {
    const url = await secret("integrations", "slackWebhookUrl");
    if (url) {
      const link = e.task ? `<${e.task.url}|${e.task.key} ${e.task.title}>` : e.project ? `*${e.project.name}*` : "";
      const text = `*${e.actor.name ?? "Someone"}* ${e.summary}${link ? ` ${link}` : ""}${e.project && e.task ? ` in *${e.project.name}*` : ""} · _${e.workspace.name}_`;
      results.push({ target: "slack", ...(await post(db, "slack", e.event, url, JSON.stringify({ text, username: brand.productName }), {})) });
    } else if (only === "slack") results.push({ target: "slack", ok: false, status: null, error: "Slack webhook URL is not set" });
  }

  for (const w of cfg.webhooks) {
    if (only ? only !== w.id : !(w.enabled && matches(w.events, e.event))) continue;
    const { cursorAt: _c, ...payload } = e;
    const body = JSON.stringify({ ...payload, source: brand.productName });
    const sec = await secret("integrations", `webhook:${w.id}`);
    const headers: Record<string, string> = { "x-event": e.event, "x-delivery": e.id, "user-agent": `${brand.productName.replace(/[^\w.-]/g, "")}-Webhooks/1.0` };
    if (sec) headers["x-signature"] = "sha256=" + createHmac("sha256", sec).update(body).digest("hex");
    results.push({ target: w.id, ...(await post(db, w.id, e.event, w.url, body, headers)) });
  }
  return results;
}

/** Loads activity rows after the cursor and turns them into events. */
export async function pendingEvents(db: Db, cursor: { at: string; id: string } | null, limit = 200) {
  const appUrl = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const rows = await db<{
    id: string; verb: string; extra: string; createdAt: Date; atText: string; workspaceId: string; wsName: string; actorId: string | null; actorName: string | null;
    actorEmail: string | null; projectId: string | null; projectKey: string | null; projectName: string | null; taskId: string | null; taskKey: string | null; taskTitle: string | null;
  }[]>`
    SELECT a.id, a.verb, a.extra, a.created_at, a.created_at::text AS at_text, a.workspace_id, w.name AS ws_name, a.actor_id, u.name AS actor_name, u.email AS actor_email,
           p.id AS project_id, p.key AS project_key, p.name AS project_name, t.id AS task_id, t.key AS task_key, t.title AS task_title
    FROM activity a JOIN workspaces w ON w.id = a.workspace_id
    LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN projects p ON p.id = a.project_id LEFT JOIN tasks t ON t.id = a.task_id
    WHERE ${cursor ? db`(a.created_at, a.id) > (${cursor.at}::text::timestamptz, ${cursor.id}) /* text: keep microseconds */` : db`a.created_at > now() - interval '5 minutes'`}
      AND (p.id IS NULL OR NOT p.is_private)    -- never broadcast private-project activity
    ORDER BY a.created_at, a.id LIMIT ${limit}`;
  return rows.map<OutEvent>((r) => ({
    id: r.id,
    cursorAt: r.atText, // microsecond precision: a millisecond ISO string would re-select the last row
    event: eventFor(r.verb),
    at: r.createdAt.toISOString(),
    workspace: { id: r.workspaceId, name: r.wsName },
    actor: { id: r.actorId, name: r.actorName, email: r.actorEmail },
    project: r.projectId ? { id: r.projectId, key: r.projectKey!, name: r.projectName! } : null,
    task: r.taskId ? { id: r.taskId, key: r.taskKey!, title: r.taskTitle!, url: `${appUrl}/#task/${r.taskId}` } : null,
    summary: `${r.verb}${r.extra ? ` ${r.extra}` : ""}`.trim(),
  }));
}
