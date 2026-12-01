import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { platform, requireSuperAdmin, signupMode } from "@/lib/platform";
import { storage } from "@/lib/storage";

export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const db = sql();
  const [[c], jobs, deliveries, p, d, mp, [ml]] = await Promise.all([
    db`SELECT (SELECT count(*)::int FROM users WHERE deleted_at IS NULL) AS users, (SELECT count(*)::int FROM workspaces) AS workspaces,
              (SELECT count(*)::int FROM projects) AS projects, (SELECT count(*)::int FROM tasks) AS tasks,
              (SELECT coalesce(sum(size_bytes), 0)::bigint FROM files) AS storage_bytes,
              (SELECT count(*)::int FROM users WHERE is_super_admin) AS super_admins`,
    db`SELECT name, last_run_at, last_ok_at, last_error FROM job_runs ORDER BY name`,
    db`SELECT target, event, status, error, created_at FROM integration_deliveries ORDER BY id DESC LIMIT 20`,
    platform(),
    storage(),
    db<{ name: string; type: string; enabled: boolean; isDefault: boolean }[]>`SELECT name, type, enabled, is_default FROM email_providers ORDER BY is_default DESC, created_at`,
    db`SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'failed')::int AS failed,
              count(*) FILTER (WHERE failover)::int AS failover FROM email_log WHERE created_at > now() - interval '24 hours'`,
  ]);
  return json({
    counts: { ...c, storageBytes: Number(c.storageBytes) },
    email: {
      providers: mp.filter((x) => x.enabled).length,
      primary: mp.find((x) => x.enabled && x.isDefault)?.name ?? mp.find((x) => x.enabled)?.name ?? (process.env.MAIL_WEBHOOK_URL ? "MAIL_WEBHOOK_URL (env)" : null),
      last24h: ml,
    },
    integrations: { connections: p.settings.integrations.connections.length, enabled: p.settings.integrations.connections.filter((x) => x.enabled).length },
    storage: { driver: d.name, source: p.settings.storage.driver === "env" ? "environment" : "platform settings" },
    signupMode: await signupMode(),
    jobs, deliveries, version: process.env.APP_VERSION ?? "dev",
  });
});
