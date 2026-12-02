/**
 * Client model — maps database rows to the exact shapes the gr8r studio SPA keeps in `S.data`
 * (see src/data/seed.js in the frontend), and loads the full state for one user + workspace.
 */
import type { Db } from "./db";
import type { Ctx, Role } from "./access";
import { visibleProjects } from "./access";

export const ROLE_OUT: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" };
export const ROLE_IN: Record<string, Role> = { Owner: "owner", Admin: "admin", Member: "member", Guest: "guest" };

const ms = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null);
const minsSince = (d: Date | null) => (d ? Math.max(0, Math.round((Date.now() - d.getTime()) / 60_000)) : null);

export function humanSize(bytes: number | null | undefined) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/* ------------------------------------------------------------------ row types */
type MemberRow = {
  id: string; name: string; email: string; role: Role; teamId: string | null; title: string; color: string;
  status: string; lastSeenAt: Date | null; tz: string; avatarUrl: string | null;
};
type ProjectRow = {
  id: string; key: string; name: string; icon: string; color: string; status: string; teamId: string | null;
  leadId: string | null; dueDate: string | null; startDate: string | null; isPrivate: boolean; description: string;
  milestones: unknown[]; extra: Record<string, unknown>; position: number; archivedAt: Date | null;
  updatedAt: Date; createdAt: Date; members: string[]; fav: boolean;
};
type TaskRow = {
  id: string; key: string; projectId: string; title: string; description: string; status: string; priority: string;
  assigneeId: string | null; createdBy: string | null; startDate: string | null; dueDate: string | null;
  estimate: string | null; recur: string | null; labels: string[]; deps: string[]; extra: Record<string, unknown>;
  position: number; completedAt: Date | null; archivedAt: Date | null; createdAt: Date; updatedAt: Date; fav: boolean;
  parentId: string | null; depth: number;
  assignedByUser: string | null; assignedByOption: string | null; assignedAt: string | null;
};
type FileRow = {
  id: string; projectId: string | null; taskId: string | null; name: string; kind: string; sizeLabel: string;
  sizeBytes: number | null; uploadedBy: string | null; createdAt: Date; storageKey: string | null; mimeType: string | null;
};

/* ------------------------------------------------------------------ mappers */
export const toMember = (r: MemberRow) => ({
  id: r.id, name: r.name, email: r.email, role: ROLE_OUT[r.role], team: r.teamId ?? "", title: r.title, c: r.color,
  status: r.status, last: r.status === "invited" ? null : minsSince(r.lastSeenAt), tz: r.tz,
  ...(r.avatarUrl ? { avatar: r.avatarUrl } : {}),
});

export const toProject = (r: ProjectRow) => ({
  ...r.extra,
  id: r.id, key: r.key, name: r.name, icon: r.icon, color: r.color, status: r.status, team: r.teamId ?? "",
  lead: r.leadId, due: r.dueDate, start: r.startDate, fav: r.fav, members: r.members, desc: r.description,
  milestones: r.milestones, last: minsSince(r.updatedAt), private: r.isPrivate,
  archived: !!r.archivedAt, archivedAt: ms(r.archivedAt),
});

export const toFile = (r: FileRow) => ({
  id: r.id, project: r.projectId, task: r.taskId, name: r.name, type: r.kind,
  size: r.sizeLabel || humanSize(r.sizeBytes), by: r.uploadedBy, at: ms(r.createdAt),
  ...(r.storageKey ? { url: `/api/files/${r.id}/download`, mime: r.mimeType } : {}),
});
const toAttachment = (r: FileRow) => {
  const { project: _p, task: _t, ...rest } = toFile(r);
  return rest;
};

/** A task; sub-tasks are tasks with `parent` set (up to 5 levels, `depth` 0–4). */
export const toTask = (r: TaskRow, atts: FileRow[] = []) => ({
  ...r.extra,
  id: r.id, key: r.key, project: r.projectId, title: r.title, status: r.status, assignee: r.assigneeId,
  assignedBy: r.assignedByUser ?? r.assignedByOption ?? null, assignedAt: r.assignedAt ?? null,
  priority: r.priority, due: r.dueDate, start: r.startDate, labels: r.labels, parent: r.parentId, depth: r.depth,
  attachments: atts.map(toAttachment), deps: r.deps, desc: r.description, estimate: r.estimate,
  created: ms(r.createdAt), updated: ms(r.updatedAt), order: r.position, fav: r.fav, recur: r.recur,
  ...(r.completedAt ? { completedAt: ms(r.completedAt) } : {}),
  archived: !!r.archivedAt, archivedAt: ms(r.archivedAt), createdBy: r.createdBy,
});

/* ------------------------------------------------------------------ queries */
export function membersQuery(db: Db, workspaceId: string) {
  return db<MemberRow[]>`
    SELECT u.id, u.name, u.email, m.role, m.team_id, u.title, u.color, m.status, u.last_seen_at, u.tz, u.avatar_url
    FROM workspace_members m JOIN users u ON u.id = m.user_id
    WHERE m.workspace_id = ${workspaceId} AND m.status <> 'deactivated'
    ORDER BY m.joined_at, (m.role = 'owner') DESC, u.id`;
}

export function projectsQuery(db: Db, ctx: Ctx, extra = db``) {
  return db<ProjectRow[]>`
    SELECT p.id, p.key, p.name, p.icon, p.color, p.status, p.team_id, p.lead_id, p.due_date, p.start_date,
           p.is_private, p.description, p.milestones, p.extra, p.position, p.archived_at, p.updated_at, p.created_at,
           coalesce((SELECT array_agg(pm.user_id ORDER BY pm.added_at) FROM project_members pm WHERE pm.project_id = p.id), '{}') AS members,
           EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ${ctx.user.id} AND f.entity_type = 'project' AND f.entity_id = p.id) AS fav
    FROM projects p WHERE ${visibleProjects(db, ctx)} ${extra}
    ORDER BY p.position, p.created_at`;
}

export async function loadTasks(db: Db, ctx: Ctx, where = db``, limit = 5000) {
  const rows = await db<TaskRow[]>`
    SELECT t.id, t.key, t.project_id, t.title, t.description, t.status, t.priority, t.assignee_id, t.created_by,
           t.start_date, t.due_date, t.estimate, t.recur, t.labels, t.deps, t.extra, t.position, t.completed_at,
           t.archived_at, t.created_at, t.updated_at, t.parent_id, t.depth,
           t.assigned_by_user, t.assigned_by_option, t.assigned_at,
           EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ${ctx.user.id} AND f.entity_type = 'task' AND f.entity_id = t.id) AS fav
    FROM tasks t JOIN projects p ON p.id = t.project_id
    WHERE ${visibleProjects(db, ctx)} ${where}
    ORDER BY t.position, t.created_at
    LIMIT ${limit}`;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const files = await db<FileRow[]>`SELECT id, project_id, task_id, name, kind, size_label, size_bytes, uploaded_by, created_at, storage_key, mime_type
                  FROM files WHERE task_id IN ${db(ids)} ORDER BY created_at`;
  const group = <T extends { taskId: string | null }>(xs: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of xs) if (x.taskId) (m.get(x.taskId) ?? m.set(x.taskId, []).get(x.taskId)!).push(x);
    return m;
  };
  const fm = group(files);
  return rows.map((r) => toTask(r, fm.get(r.id)));
}

export async function loadTask(db: Db, ctx: Ctx, id: string) {
  const [t] = await loadTasks(db, ctx, db`AND t.id = ${id}`, 1);
  return t ?? null;
}

export async function loadProject(db: Db, ctx: Ctx, id: string) {
  const [p] = await projectsQuery(db, ctx, db`AND p.id = ${id}`);
  return p ? toProject(p) : null;
}

/* ------------------------------------------------------------------ full SPA state */
export async function loadState(db: Db, ctx: Ctx, currentSessionId: string) {
  const wsId = ctx.workspaceId;
  const vis = visibleProjects(db, ctx);
  const [ws, workspaces, members, teams, projects, tasks, comments, activity, notifs, files, events, views, sessions, invoices, user, labels, statuses, assigners] =
    await Promise.all([
      db`SELECT id, name, url, color, brand, plan FROM workspaces WHERE id = ${wsId}`,
      db`SELECT w.id, w.name, w.color, w.plan, w.brand, w.url FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
         WHERE m.user_id = ${ctx.user.id} AND m.status = 'active' ORDER BY m.joined_at`,
      membersQuery(db, wsId),
      db`SELECT id, name, icon, color, description FROM teams WHERE workspace_id = ${wsId} ORDER BY created_at`,
      projectsQuery(db, ctx),
      loadTasks(db, ctx),
      db`SELECT c.id, c.task_id, c.author_id, c.body, c.reactions, c.extra, c.edited_at, c.created_at
         FROM comments c JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = t.project_id
         WHERE ${vis} ORDER BY c.created_at`,
      db`SELECT a.id, a.actor_id, a.verb, a.task_id, a.project_id, a.extra, a.created_at FROM activity a
         LEFT JOIN projects p ON p.id = a.project_id
         WHERE a.workspace_id = ${wsId} AND (a.project_id IS NULL OR ${vis})
         ORDER BY a.created_at DESC LIMIT 300`,
      db`SELECT id, type, actor_id, task_id, project_id, text, snippet, read_at, extra, created_at FROM notifications
         WHERE user_id = ${ctx.user.id} AND workspace_id = ${wsId} ORDER BY created_at DESC LIMIT 200`,
      db<FileRow[]>`SELECT f.id, f.project_id, f.task_id, f.name, f.kind, f.size_label, f.size_bytes, f.uploaded_by, f.created_at,
                f.storage_key, f.mime_type
         FROM files f LEFT JOIN projects p ON p.id = f.project_id
         WHERE f.workspace_id = ${wsId} AND (f.project_id IS NULL OR ${vis}) ORDER BY f.created_at DESC`,
      db`SELECT e.id, e.title, e.date, e.time, e.project_id, e.extra FROM events e LEFT JOIN projects p ON p.id = e.project_id
         WHERE e.workspace_id = ${wsId} AND (e.project_id IS NULL OR ${vis}) ORDER BY e.date, e.time`,
      db`SELECT id, project_id, name, type, filters, extra FROM saved_views
         WHERE workspace_id = ${wsId} AND user_id = ${ctx.user.id} ORDER BY created_at`,
      db`SELECT id, user_agent, ip::text AS ip, last_used_at FROM sessions
         WHERE user_id = ${ctx.user.id} AND revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC`,
      db`SELECT id, issued_on, amount_cents, currency, status FROM invoices WHERE workspace_id = ${wsId} ORDER BY issued_on DESC`,
      db`SELECT prefs, notif_prefs, recent_searches, totp_enabled_at IS NOT NULL AS tfa_enabled FROM users WHERE id = ${ctx.user.id}`,
      db<{ id: string; name: string; color: string; position: number }[]>`SELECT id, name, color, position FROM workspace_labels WHERE workspace_id = ${wsId} ORDER BY position, created_at`,
      db<{ id: string; name: string; color: string; category: string; position: number }[]>`SELECT id, name, color, category, position FROM workspace_statuses WHERE workspace_id = ${wsId} ORDER BY position, created_at`,
      db<{ id: string; name: string; position: number }[]>`SELECT id, name, position FROM workspace_assigners WHERE workspace_id = ${wsId} ORDER BY position, created_at`,
    ]);

  const w = ws[0];
  const u = user[0];
  return {
    workspaceId: wsId,
    role: ROLE_OUT[ctx.role],
    prefs: { ...(u.prefs as object), name: ctx.user.name, title: ctx.user.title ?? "" },
    data: {
      ws: { id: w.id, name: w.name, url: w.url, c: w.color, brand: w.brand },
      workspaces: workspaces.map((x) => ({ id: x.id, name: x.name, c: x.color, plan: x.plan, brand: x.brand, url: x.url })),
      plan: w.plan,
      me: ctx.user.id,
      members: members.map(toMember),
      teams: teams.map((t) => ({ id: t.id, name: t.name, icon: t.icon, c: t.color, desc: t.description })),
      labels: labels.map((l) => ({ id: l.id, name: l.name, c: l.color, order: l.position })),
      statuses: statuses.map((s) => ({ id: s.id, name: s.name, c: s.color, cat: s.category, order: s.position })),
      assigners: assigners.map((a) => ({ id: a.id, name: a.name, order: a.position })),
      projects: projects.map(toProject),
      projOrder: projects.map((p) => p.id),
      tasks,
      comments: comments.map((c) => ({
        ...c.extra, id: c.id, task: c.taskId, by: c.authorId, at: ms(c.createdAt), text: c.body, re: c.reactions,
        ...(c.editedAt ? { edited: ms(c.editedAt) } : {}),
      })),
      activity: activity.map((a) => ({
        id: a.id, by: a.actorId, verb: a.verb, task: a.taskId, project: a.projectId, at: ms(a.createdAt), extra: a.extra,
      })),
      notifs: notifs.map((n) => ({
        ...n.extra, id: n.id, type: n.type, by: n.actorId, ...(n.taskId ? { task: n.taskId } : {}),
        ...(n.projectId ? { project: n.projectId } : {}), text: n.text, snippet: n.snippet, at: ms(n.createdAt), read: !!n.readAt,
      })),
      files: files.map(toFile),
      events: events.map((e) => ({ ...e.extra, id: e.id, title: e.title, date: e.date, time: e.time, project: e.projectId })),
      savedViews: views.map((v) => ({ ...v.extra, id: v.id, project: v.projectId, name: v.name, type: v.type, filters: v.filters })),
      recentSearches: u.recentSearches,
      sessions: sessions.map((s) => ({
        id: s.id, dev: describeAgent(s.userAgent), loc: s.ip ?? "Unknown location",
        at: s.id === currentSessionId ? "Active now" : relTime(s.lastUsedAt), cur: s.id === currentSessionId,
      })),
      invoices: invoices.map((i) => ({
        id: i.id, date: i.issuedOn, amt: new Intl.NumberFormat("en-US", { style: "currency", currency: i.currency }).format(i.amountCents / 100), st: i.status,
      })),
      tfa: u.tfaEnabled,
      notifPrefs: u.notifPrefs,
    },
  };
}

function describeAgent(ua: string | null) {
  if (!ua) return "Unknown device";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari" : /curl|node|undici/i.test(ua) ? "API client" : "Browser";
  return `${os} · ${br}`;
}

function relTime(d: Date) {
  const m = Math.round((Date.now() - d.getTime()) / 60_000);
  if (m < 2) return "Active now";
  if (m < 60) return `${m} minutes ago`;
  if (m < 1440) return `${Math.round(m / 60)} hours ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
