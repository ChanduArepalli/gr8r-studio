/**
 * Background worker (separate container, same image): `node dist-scripts/worker.mjs`
 *
 * Every job takes a Postgres advisory lock, so any number of worker replicas can run safely —
 * each job executes on exactly one of them per tick. Results land in the job_runs table and in
 * JSON logs. `--once` runs every job immediately and exits (used by tests / cron-style hosting).
 */
import postgres from "postgres";
import pino from "pino";
import { storage } from "../src/lib/storage";
import { deliver, pendingEvents } from "../src/lib/integrations";
import { platform } from "../src/lib/platform";
import { deliverNotifications } from "../src/lib/notify-mail";
import { processUpdates } from "../src/lib/telegram-bot";

const log = pino({ base: { service: "gr8r-worker" }, timestamp: pino.stdTimeFunctions.isoTime });
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = postgres(url, { max: 4, onnotice: () => {}, transform: { column: { from: postgres.toCamel, to: postgres.fromCamel } } });

type Job = { name: string; everyMs: number; lock: number; run: () => Promise<Record<string, number>> };

const jobs: Job[] = [
  {
    name: "retention",
    everyMs: 60 * 60_000,
    lock: 910001,
    async run() {
      const stats = { activity: 0, audit: 0, notifications: 0, tasks: 0, projects: 0, workspaces: 0 };
      const wss = await sql<{ id: string; r: Record<string, number | null> }[]>`
        SELECT id, coalesce(settings->'retention', '{}'::jsonb) AS r FROM workspaces`;
      for (const w of wss) {
        const r: Record<string, number | null | undefined> = { notificationsDays: 90, ...w.r };
        const days = (n: number | null | undefined) => (n && n > 0 ? n : null);
        if (days(r.activityDays))
          stats.activity += (await sql`DELETE FROM activity WHERE workspace_id = ${w.id} AND created_at < now() - make_interval(days => ${r.activityDays!})`).count;
        if (days(r.auditDays))
          stats.audit += (await sql`DELETE FROM audit_events WHERE workspace_id = ${w.id} AND created_at < now() - make_interval(days => ${r.auditDays!})`).count;
        if (days(r.notificationsDays))
          stats.notifications += (await sql`DELETE FROM notifications WHERE workspace_id = ${w.id} AND created_at < now() - make_interval(days => ${r.notificationsDays!})`).count;
        if (days(r.archivedPurgeDays)) {
          await sql.begin(async (t) => {
            const cutoff = t`now() - make_interval(days => ${r.archivedPurgeDays!})`;
            // blobs of files that will cascade away get tombstoned for deletion
            await t`INSERT INTO blob_deletions (storage_key)
                    SELECT f.storage_key FROM files f
                    LEFT JOIN tasks tk ON tk.id = f.task_id LEFT JOIN projects p ON p.id = f.project_id
                    WHERE f.workspace_id = ${w.id} AND f.storage_key IS NOT NULL
                      AND ((tk.archived_at IS NOT NULL AND tk.archived_at < ${cutoff}) OR (p.archived_at IS NOT NULL AND p.archived_at < ${cutoff}))
                    ON CONFLICT DO NOTHING`;
            stats.tasks += (await t`DELETE FROM tasks WHERE workspace_id = ${w.id} AND archived_at < ${cutoff}`).count;
            stats.projects += (await t`DELETE FROM projects WHERE workspace_id = ${w.id} AND archived_at < ${cutoff}`).count;
          });
        }
        stats.workspaces++;
      }
      return stats;
    },
  },
  {
    name: "sessions-cleanup",
    everyMs: 60 * 60_000,
    lock: 910002,
    async run() {
      const s = await sql`DELETE FROM sessions WHERE expires_at < now() - interval '1 day' OR revoked_at < now() - interval '30 days'`;
      const t = await sql`DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`;
      return { sessions: s.count, tokens: t.count };
    },
  },
  {
    name: "blob-deletions",
    everyMs: 5 * 60_000,
    lock: 910003,
    async run() {
      const rows = await sql<{ storageKey: string }[]>`SELECT storage_key FROM blob_deletions WHERE attempts < 20 ORDER BY created_at LIMIT 500`;
      let ok = 0, failed = 0;
      for (const r of rows) {
        try {
          await (await storage()).del(r.storageKey);
          await sql`DELETE FROM blob_deletions WHERE storage_key = ${r.storageKey}`;
          ok++;
        } catch {
          await sql`UPDATE blob_deletions SET attempts = attempts + 1 WHERE storage_key = ${r.storageKey}`;
          failed++;
        }
      }
      return { deleted: ok, failed };
    },
  },
  {
    // Slack / Teams / Discord / webhook connections for activity (cursor = last delivered activity's (created_at, id))
    name: "integrations",
    everyMs: 30_000,
    lock: 910005,
    async run() {
      const cfg = (await platform(sql as never, true)).settings.integrations;
      const [st] = await sql<{ lastStats: { cursor?: { at: string; id: string } } }[]>`SELECT last_stats FROM job_runs WHERE name = 'integrations'`;
      const cursor = st?.lastStats?.cursor ?? null;
      const active = cfg.connections.some((c) => c.enabled);
      const events = await pendingEvents(sql as never, cursor);
      let delivered = 0, failed = 0;
      if (active) for (const e of events) for (const r of await deliver(sql as never, e)) r.ok ? delivered++ : failed++;
      const last = events.at(-1);
      return { events: events.length, delivered, failed, cursor: (last ? { at: last.cursorAt ?? last.at, id: last.id } : cursor ?? { at: new Date().toISOString(), id: "" }) as never };
    },
  },
  {
    // email + Telegram delivery of new notifications (outbox: notifications.email_state / telegram_state)
    name: "notification-delivery",
    everyMs: 15_000,
    lock: 910006,
    async run() {
      return deliverNotifications(sql as never);
    },
  },
  {
    // Telegram bot: account linking (/start <code>), /stop, /chatid — polled, so no public webhook is needed
    name: "telegram-updates",
    everyMs: 5_000,
    lock: 910007,
    async run() {
      const [st] = await sql<{ lastStats: { offset?: number; bot?: string } }[]>`SELECT last_stats FROM job_runs WHERE name = 'telegram-updates'`;
      return processUpdates(sql as never, st?.lastStats ?? {}) as never;
    },
  },
  {
    name: "due-reminders",
    everyMs: 60 * 60_000,
    lock: 910004,
    async run() {
      // one reminder per task per due date, to the assignee, for open tasks due tomorrow
      const r = await sql`
        INSERT INTO notifications (workspace_id, user_id, type, task_id, project_id, text, snippet, extra)
        SELECT t.workspace_id, t.assignee_id, 'update', t.id, t.project_id, 'is due tomorrow', t.title,
               jsonb_build_object('dueNotice', t.due_date::text)
        FROM tasks t JOIN workspace_members m ON m.workspace_id = t.workspace_id AND m.user_id = t.assignee_id AND m.status = 'active'
        WHERE t.status_category <> 'done' AND t.archived_at IS NULL AND t.due_date = current_date + 1
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.task_id = t.id AND n.user_id = t.assignee_id
                          AND n.extra->>'dueNotice' = t.due_date::text)`;
      return { reminders: r.count };
    },
  },
];

async function runJob(j: Job) {
  const [{ locked }] = await sql<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${j.lock}) AS locked`;
  if (!locked) return;
  const started = Date.now();
  try {
    const stats = await j.run();
    await sql`INSERT INTO job_runs (name, last_run_at, last_ok_at, last_error, last_stats) VALUES (${j.name}, now(), now(), NULL, ${sql.json(stats)})
              ON CONFLICT (name) DO UPDATE SET last_run_at = now(), last_ok_at = now(), last_error = NULL, last_stats = excluded.last_stats`;
    log.info({ job: j.name, ms: Date.now() - started, stats }, "job ok");
  } catch (e) {
    const msg = (e as Error).message;
    await sql`INSERT INTO job_runs (name, last_run_at, last_error) VALUES (${j.name}, now(), ${msg})
              ON CONFLICT (name) DO UPDATE SET last_run_at = now(), last_error = excluded.last_error`.catch(() => {});
    log.error({ job: j.name, err: msg }, "job failed");
  } finally {
    await sql`SELECT pg_advisory_unlock(${j.lock})`;
  }
}

async function due(j: Job) {
  const [r] = await sql<{ lastRunAt: Date | null }[]>`SELECT last_run_at FROM job_runs WHERE name = ${j.name}`;
  return !r?.lastRunAt || Date.now() - r.lastRunAt.getTime() >= j.everyMs;
}

async function main() {
  const once = process.argv.includes("--once");
  log.info({ jobs: jobs.map((j) => j.name), once }, "worker started");
  if (once) {
    for (const j of jobs) await runJob(j);
    await sql.end();
    process.exit(0); // close Redis subscriptions opened by the settings cache
  }
  let stopping = false;
  const stop = () => {
    stopping = true;
    log.info("worker stopping");
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  while (!stopping) {
    for (const j of jobs) if (!stopping && (await due(j).catch(() => false))) await runJob(j);
    for (let i = 0; i < 5 && !stopping; i++) await new Promise((r) => setTimeout(r, 1000)); // 5 s tick; each job keeps its own interval
  }
  await sql.end({ timeout: 5 });
  process.exit(0);
}

main().catch((e) => {
  log.fatal({ err: e.message }, "worker crashed");
  process.exit(1);
});
