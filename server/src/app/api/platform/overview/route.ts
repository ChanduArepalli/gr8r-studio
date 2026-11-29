import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { platform, requireSuperAdmin, signupMode } from "@/lib/platform";
import { storage } from "@/lib/storage";

export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const db = sql();
  const [[c], jobs, deliveries, p, d] = await Promise.all([
    db`SELECT (SELECT count(*)::int FROM users WHERE deleted_at IS NULL) AS users, (SELECT count(*)::int FROM workspaces) AS workspaces,
              (SELECT count(*)::int FROM projects) AS projects, (SELECT count(*)::int FROM tasks) AS tasks,
              (SELECT coalesce(sum(size_bytes), 0)::bigint FROM files) AS storage_bytes,
              (SELECT count(*)::int FROM users WHERE is_super_admin) AS super_admins`,
    db`SELECT name, last_run_at, last_ok_at, last_error FROM job_runs ORDER BY name`,
    db`SELECT target, event, status, error, created_at FROM integration_deliveries ORDER BY id DESC LIMIT 20`,
    platform(),
    storage(),
  ]);
  return json({
    counts: { ...c, storageBytes: Number(c.storageBytes) },
    email: { provider: p.versions.email ? p.settings.email.provider : process.env.MAIL_WEBHOOK_URL ? "webhook (env)" : "log" },
    storage: { driver: d.name, source: p.settings.storage.driver === "env" ? "environment" : "platform settings" },
    signupMode: await signupMode(),
    jobs, deliveries, version: process.env.APP_VERSION ?? "dev",
  });
});
