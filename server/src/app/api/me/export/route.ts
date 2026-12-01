import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { audit } from "@/lib/audit";

/** GDPR Art. 15 / 20: everything stored about the signed-in person, machine-readable. */
export const GET = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`export:${a.user.id}`, 5, 60 * 60_000);
  const db = sql();
  const id = a.user.id;
  const [profile, memberships, sessions, identities, tasksCreated, tasksAssigned, comments, activity, notifications, views, files, favorites, auditTrail, telegram] =
    await Promise.all([
      db`SELECT id, email, name, title, color, tz, prefs, notif_prefs, recent_searches, totp_enabled_at IS NOT NULL AS two_factor, email_verified_at, last_seen_at, created_at FROM users WHERE id = ${id}`,
      db`SELECT w.id, w.name, m.role, m.status, m.joined_at FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ${id}`,
      db`SELECT id, user_agent, host(ip) AS ip, created_at, last_used_at, expires_at, revoked_at FROM sessions WHERE user_id = ${id}`,
      db`SELECT c.name AS connection, i.subject, i.last_login_at FROM identities i JOIN sso_connections c ON c.id = i.connection_id WHERE i.user_id = ${id}`,
      db`SELECT id, workspace_id, key, title, status, created_at FROM tasks WHERE created_by = ${id}`,
      db`SELECT id, workspace_id, key, title, status, due_date FROM tasks WHERE assignee_id = ${id}`,
      db`SELECT id, task_id, body, created_at, edited_at FROM comments WHERE author_id = ${id}`,
      db`SELECT verb, task_id, project_id, extra, created_at FROM activity WHERE actor_id = ${id} ORDER BY created_at`,
      db`SELECT type, text, snippet, read_at, created_at FROM notifications WHERE user_id = ${id}`,
      db`SELECT id, name, type, filters FROM saved_views WHERE user_id = ${id}`,
      db`SELECT id, name, kind, size_bytes, created_at FROM files WHERE uploaded_by = ${id}`,
      db`SELECT entity_type, entity_id FROM favorites WHERE user_id = ${id}`,
      db`SELECT action, target_type, target_id, host(ip) AS ip, created_at FROM audit_events WHERE actor_id = ${id} ORDER BY id`,
      db`SELECT chat_id::text AS chat_id, username, first_name, linked_at FROM telegram_links WHERE user_id = ${id}`,
    ]);
  await audit(null, { actor: { id, email: a.user.email }, action: "user.data_exported" });
  const doc = { format: "gr8r-personal-data/v1", exportedAt: new Date().toISOString(), profile: profile[0], memberships, sessions, identities,
    tasksCreated, tasksAssigned, comments, activity, notifications, savedViews: views, filesUploaded: files, favorites, securityLog: auditTrail, telegram: telegram[0] ?? null };
  return new Response(JSON.stringify(doc, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="my-gr8r-data.json"`, "cache-control": "no-store" },
  });
});
