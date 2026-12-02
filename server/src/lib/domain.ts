/**
 * Domain writes. Every mutation — whether it comes from a REST route or from the SPA's
 * /api/state/sync batch — goes through these functions, so validation, permissions and
 * side effects (notifications, favorites, activity) live in exactly one place.
 *
 * Inputs use the SPA's object shapes (see model.ts).
 */
import { z } from "zod";
import type { Db } from "./db";
import { type Ctx, ID_RE, assertWriter, assertAdmin, assertMembers, assertProjectAccess, atLeast, visibleProjects, taskProject } from "./access";
import { issueToken } from "./tokens";
import { ApiError, badRequest, forbidden, notFound, conflict } from "./errors";
import { cleanHtml, plain } from "./sanitize";
import { notify, mentionedUserIds, logActivity } from "./activity";
import { ROLE_IN } from "./model";
import { auditCtx } from "./audit";

/* ------------------------------------------------------------------ shared schemas */
export const zId = z.string().regex(ID_RE, "Invalid id");
const zRef = z
  .union([zId, z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const zDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));
const zMs = z.number().finite().nullable().optional();
const toTs = (v: number | null | undefined) => (v == null ? null : new Date(Math.min(v, Date.now() + 60_000)));
const zColorHex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected #RRGGBB");

/** Splits known keys from the rest so unknown UI fields survive a round-trip in `extra`. */
function splitExtra(raw: unknown, known: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (!known.includes(k) && v !== undefined && typeof v !== "function") out[k] = v;
  const size = JSON.stringify(out).length;
  if (size > 32_000) throw badRequest("Too much extra data on this record");
  return out;
}

async function setFavorite(db: Db, ctx: Ctx, type: "project" | "task", id: string, fav: boolean | undefined) {
  if (fav === undefined) return;
  if (fav)
    await db`INSERT INTO favorites (user_id, entity_type, entity_id) VALUES (${ctx.user.id}, ${type}, ${id}) ON CONFLICT DO NOTHING`;
  else await db`DELETE FROM favorites WHERE user_id = ${ctx.user.id} AND entity_type = ${type} AND entity_id = ${id}`;
}

async function ownedByWorkspace(db: Db, table: "projects" | "tasks" | "teams" | "files" | "events", id: string, ws: string) {
  const rows = await db`SELECT workspace_id FROM ${db(table)} WHERE id = ${id}`;
  if (rows.length && rows[0].workspaceId !== ws) throw conflict("That id is already in use");
  return rows.length > 0;
}

/* ================================================================== teams */
export const TeamIn = z.object({
  id: zId,
  name: z.string().trim().min(1).max(80),
  icon: z.string().max(40).default("users"),
  c: zColorHex.default("#8A867E"),
  desc: z.string().max(500).default(""),
});

export async function putTeam(db: Db, ctx: Ctx, raw: unknown) {
  assertWriter(ctx);
  const v = TeamIn.parse(raw);
  await ownedByWorkspace(db, "teams", v.id, ctx.workspaceId);
  await db`
    INSERT INTO teams (id, workspace_id, name, icon, color, description)
    VALUES (${v.id}, ${ctx.workspaceId}, ${v.name}, ${v.icon}, ${v.c}, ${v.desc})
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, icon = excluded.icon, color = excluded.color,
      description = excluded.description
    WHERE teams.workspace_id = ${ctx.workspaceId}`;
  return v.id;
}

export async function deleteTeam(db: Db, ctx: Ctx, id: string) {
  assertAdmin(ctx);
  const r = await db`DELETE FROM teams WHERE id = ${id} AND workspace_id = ${ctx.workspaceId} RETURNING id`;
  if (!r.length) throw notFound("Team");
  await auditCtx(db, ctx, "team.deleted", { type: "team", id });
}

/* ================================================================== labels + statuses (workflow) */
export const PALETTE = ["gray", "blue", "teal", "green", "amber", "orange", "red", "rose", "violet", "st-backlog", "st-todo", "st-progress", "st-review", "st-done"] as const;
const WfId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Use lowercase letters, numbers, - or _");
const LabelIn = z.object({ id: WfId, name: z.string().trim().min(1).max(40).regex(/^[^<>"]+$/, 'Names can\'t contain < > or "'), c: z.enum(PALETTE).default("gray"), order: z.number().finite().optional() });
const StatusIn = LabelIn.extend({ cat: z.enum(["not_started", "active", "done"]) });

/** Labels: any writer can add one (e.g. from the label picker); renaming, recolouring and deleting need an admin. */
export async function putLabel(db: Db, ctx: Ctx, raw: unknown) {
  assertWriter(ctx);
  const v = LabelIn.parse(raw);
  const [cur] = await db<{ name: string; color: string }[]>`SELECT name, color FROM workspace_labels WHERE workspace_id = ${ctx.workspaceId} AND id = ${v.id}`;
  if (cur && (cur.name !== v.name || cur.color !== v.c)) assertAdmin(ctx);
  const [dupe] = await db`SELECT 1 FROM workspace_labels WHERE workspace_id = ${ctx.workspaceId} AND id <> ${v.id} AND lower(btrim(name)) = lower(${v.name})`;
  if (dupe) throw conflict(`A label called "${v.name}" already exists`);
  await db`
    INSERT INTO workspace_labels (workspace_id, id, name, color, position)
    VALUES (${ctx.workspaceId}, ${v.id}, ${v.name}, ${v.c}, coalesce(${v.order ?? null}, (SELECT coalesce(max(position), 0) + 1 FROM workspace_labels WHERE workspace_id = ${ctx.workspaceId})))
    ON CONFLICT (workspace_id, id) DO UPDATE SET name = excluded.name, color = excluded.color, position = coalesce(${v.order ?? null}, workspace_labels.position)`;
  if (!cur) await auditCtx(db, ctx, "label.created", { type: "label", id: v.id }, { name: v.name });
  return v.id;
}

/* ------------------------------------------------------------------ "Assigned by" options */
// Options are ids "ab-…"; member ids never start with "ab-", so a task's assignedBy is unambiguous.
export const ASSIGNER_RE = /^ab-[a-z0-9_-]{1,36}$/;
const AssignerIn = z.object({
  id: z.string().regex(ASSIGNER_RE, "Invalid option id"),
  name: z.string().trim().min(1).max(60).regex(/^[^<>"]+$/, 'Names can\'t contain < > or "'),
  order: z.number().finite().optional(),
});

/** "Assigned by" options: any writer can add one from the picker; renaming and deleting need an admin. */
export async function putAssigner(db: Db, ctx: Ctx, raw: unknown) {
  assertWriter(ctx);
  const v = AssignerIn.parse(raw);
  const [cur] = await db<{ name: string }[]>`SELECT name FROM workspace_assigners WHERE workspace_id = ${ctx.workspaceId} AND id = ${v.id}`;
  if (cur && cur.name !== v.name) assertAdmin(ctx);
  const [dupe] = await db`SELECT 1 FROM workspace_assigners WHERE workspace_id = ${ctx.workspaceId} AND id <> ${v.id} AND lower(btrim(name)) = lower(${v.name})`;
  if (dupe) throw conflict(`"${v.name}" is already in the list`);
  await db`
    INSERT INTO workspace_assigners (workspace_id, id, name, position)
    VALUES (${ctx.workspaceId}, ${v.id}, ${v.name}, coalesce(${v.order ?? null}, (SELECT coalesce(max(position), 0) + 1 FROM workspace_assigners WHERE workspace_id = ${ctx.workspaceId})))
    ON CONFLICT (workspace_id, id) DO UPDATE SET name = excluded.name, position = coalesce(${v.order ?? null}, workspace_assigners.position)`;
  if (!cur) await auditCtx(db, ctx, "assigner.created", { type: "assigner", id: v.id }, { name: v.name });
  return v.id;
}

/** Deleting an option clears it from tasks (foreign key ON DELETE SET NULL). */
export async function deleteAssigner(db: Db, ctx: Ctx, id: string) {
  assertAdmin(ctx);
  const r = await db`DELETE FROM workspace_assigners WHERE workspace_id = ${ctx.workspaceId} AND id = ${id} RETURNING id`;
  if (r.length) await auditCtx(db, ctx, "assigner.deleted", { type: "assigner", id });
}

export async function deleteLabel(db: Db, ctx: Ctx, id: string) {
  assertAdmin(ctx);
  await db`UPDATE tasks SET labels = array_remove(labels, ${id}) WHERE workspace_id = ${ctx.workspaceId} AND ${id} = ANY(labels)`;
  const r = await db`DELETE FROM workspace_labels WHERE workspace_id = ${ctx.workspaceId} AND id = ${id} RETURNING id`;
  if (r.length) await auditCtx(db, ctx, "label.deleted", { type: "label", id });
}

type StatusRow = { id: string; name: string; category: "not_started" | "active" | "done" };
export const workspaceStatuses = (db: Db, ws: string) =>
  db<StatusRow[]>`SELECT id, name, category FROM workspace_statuses WHERE workspace_id = ${ws} ORDER BY position, created_at`;

/** Default open status ("todo" when the workspace still has it) and default done status. */
export const openStatus = (sts: StatusRow[]) => sts.find((s) => s.id === "todo" && s.category === "not_started") ?? sts.find((s) => s.category === "not_started") ?? sts.find((s) => s.category !== "done")!;
export const doneStatus = (sts: StatusRow[]) => sts.find((s) => s.id === "done" && s.category === "done") ?? sts.find((s) => s.category === "done")!;

/** Statuses (admins): the workspace always keeps at least one "done" and one not-done status. */
export async function putStatus(db: Db, ctx: Ctx, raw: unknown) {
  assertAdmin(ctx);
  const v = StatusIn.parse(raw);
  const [dupe] = await db`SELECT 1 FROM workspace_statuses WHERE workspace_id = ${ctx.workspaceId} AND id <> ${v.id} AND lower(btrim(name)) = lower(${v.name})`;
  if (dupe) throw conflict(`A status called "${v.name}" already exists`);
  const [cur] = await db<{ category: string }[]>`SELECT category FROM workspace_statuses WHERE workspace_id = ${ctx.workspaceId} AND id = ${v.id}`;
  await db`
    INSERT INTO workspace_statuses (workspace_id, id, name, color, category, position)
    VALUES (${ctx.workspaceId}, ${v.id}, ${v.name}, ${v.c}, ${v.cat}, coalesce(${v.order ?? null}, (SELECT coalesce(max(position), 0) + 1 FROM workspace_statuses WHERE workspace_id = ${ctx.workspaceId})))
    ON CONFLICT (workspace_id, id) DO UPDATE SET name = excluded.name, color = excluded.color, category = excluded.category,
      position = coalesce(${v.order ?? null}, workspace_statuses.position)`;
  await assertWorkflowValid(db, ctx.workspaceId);
  await auditCtx(db, ctx, cur ? "status.updated" : "status.created", { type: "status", id: v.id }, { name: v.name, category: v.cat, ...(cur && cur.category !== v.cat ? { previousCategory: cur.category } : {}) });
  return v.id;
}

export async function deleteStatus(db: Db, ctx: Ctx, id: string) {
  assertAdmin(ctx);
  const [{ n }] = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM tasks WHERE workspace_id = ${ctx.workspaceId} AND status = ${id}`;
  if (n) throw badRequest(`${n} task${n === 1 ? " still uses" : "s still use"} this status. Move ${n === 1 ? "it" : "them"} to another status first.`);
  const r = await db`DELETE FROM workspace_statuses WHERE workspace_id = ${ctx.workspaceId} AND id = ${id} RETURNING id`;
  if (!r.length) return;
  await assertWorkflowValid(db, ctx.workspaceId);
  await auditCtx(db, ctx, "status.deleted", { type: "status", id });
}

async function assertWorkflowValid(db: Db, ws: string) {
  const [c] = await db<{ done: number; open: number }[]>`
    SELECT count(*) FILTER (WHERE category = 'done')::int AS done, count(*) FILTER (WHERE category <> 'done')::int AS open
    FROM workspace_statuses WHERE workspace_id = ${ws}`;
  if (!c.done) throw badRequest("Keep at least one status in the Done category");
  if (!c.open) throw badRequest("Keep at least one status that isn't Done");
}

/* ================================================================== members */
export const MemberIn = z.object({
  id: zId,
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["Owner", "Admin", "Member", "Guest"]).default("Member"),
  team: zRef,
  title: z.string().max(120).default("Member"),
  c: zColorHex.default("#6B7280"),
  status: z.enum(["active", "invited"]).default("invited"),
  tz: z.string().max(80).default("—"),
});

/**
 * Upserts a workspace member. New ids/emails become invitations.
 * Admins manage role/team/anyone's profile; members may edit their own name/title/colour/tz.
 * Returns the invite token for newly invited users (the caller decides how to deliver it).
 */
export async function putMember(db: Db, ctx: Ctx, raw: unknown): Promise<{ id: string; inviteToken?: string }> {
  const v = MemberIn.parse(raw);
  const role = ROLE_IN[v.role];
  const [cur] = await db<{ userId: string; role: string; teamId: string | null }[]>`
    SELECT m.user_id, m.role, m.team_id FROM workspace_members m WHERE m.workspace_id = ${ctx.workspaceId} AND m.user_id = ${v.id}`;

  if (cur) {
    const self = v.id === ctx.user.id;
    const admin = atLeast(ctx.role, "admin");
    if (!self && !admin) throw forbidden("Only admins can edit other members");
    if (role !== cur.role) {
      if (!admin) throw forbidden("Only admins can change roles");
      if (role === "owner" || cur.role === "owner") throw forbidden("Use ownership transfer to change the owner");
      if (cur.role === "admin" && ctx.role !== "owner" && !self) throw forbidden("Only the owner can change an admin's role");
    }
    if ((v.team ?? null) !== cur.teamId && !admin && !self) throw forbidden("Only admins can move members between teams");
    if (v.team) await assertTeam(db, ctx, v.team);
    await db`UPDATE workspace_members SET role = ${role}, team_id = ${v.team} WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${v.id}`;
    if (role !== cur.role) await auditCtx(db, ctx, "member.role_changed", { type: "user", id: v.id }, { from: cur.role, to: role });
    await db`UPDATE users SET name = ${v.name}, title = ${v.title}, color = ${v.c}, tz = ${v.tz} WHERE id = ${v.id}`;
    return { id: v.id };
  }

  // ---- invitation
  assertAdmin(ctx);
  if (role === "owner") throw badRequest("Invite as Admin, then transfer ownership");
  if (v.team) await assertTeam(db, ctx, v.team);
  let [user] = await db<{ id: string }[]>`SELECT id FROM users WHERE email = ${v.email}`;
  if (!user) {
    [user] = await db<{ id: string }[]>`
      INSERT INTO users (id, email, name, title, color, tz) VALUES (${v.id}, ${v.email}, ${v.name}, ${v.title}, ${v.c}, ${v.tz})
      ON CONFLICT (id) DO UPDATE SET id = users.id RETURNING id`;
    if (user.id !== v.id) throw conflict("That id is already in use");
  }
  await db`
    INSERT INTO workspace_members (workspace_id, user_id, role, status, team_id, invited_by)
    VALUES (${ctx.workspaceId}, ${user.id}, ${role}, 'invited', ${v.team}, ${ctx.user.id})
    ON CONFLICT (workspace_id, user_id) DO NOTHING`;
  const inviteToken = await issueToken(db, user.id, "invite", 14 * 24);
  await auditCtx(db, ctx, "member.invited", { type: "user", id: user.id }, { email: v.email, role });
  return { id: user.id, inviteToken };
}

async function assertTeam(db: Db, ctx: Ctx, teamId: string) {
  const r = await db`SELECT 1 FROM teams WHERE id = ${teamId} AND workspace_id = ${ctx.workspaceId}`;
  if (!r.length) throw badRequest("Unknown team");
}

export async function removeMember(db: Db, ctx: Ctx, userId: string) {
  const self = userId === ctx.user.id;
  if (!self) assertAdmin(ctx);
  const [m] = await db<{ role: string }[]>`SELECT role FROM workspace_members WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${userId}`;
  if (!m) throw notFound("Member");
  if (m.role === "owner") throw forbidden("Transfer ownership before removing the owner");
  if (m.role === "admin" && ctx.role !== "owner" && !self) throw forbidden("Only the owner can remove an admin");
  await db`DELETE FROM project_members pm USING projects p
           WHERE pm.project_id = p.id AND p.workspace_id = ${ctx.workspaceId} AND pm.user_id = ${userId}`;
  await db`UPDATE tasks SET assignee_id = NULL WHERE workspace_id = ${ctx.workspaceId} AND assignee_id = ${userId}`;
  await db`DELETE FROM workspace_members WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${userId}`;
  await auditCtx(db, ctx, self ? "member.left" : "member.removed", { type: "user", id: userId }, { role: m.role });
}

export async function transferOwnership(db: Db, ctx: Ctx, toUserId: string) {
  if (ctx.role !== "owner") throw forbidden("Only the owner can transfer ownership");
  const [m] = await db`SELECT status FROM workspace_members WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${toUserId}`;
  if (!m || m.status !== "active") throw badRequest("The new owner must be an active member");
  await db`UPDATE workspace_members SET role = 'admin' WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${ctx.user.id}`;
  await db`UPDATE workspace_members SET role = 'owner' WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${toUserId}`;
  await auditCtx(db, ctx, "workspace.ownership_transferred", { type: "user", id: toUserId });
}

/* ================================================================== projects */
const Milestone = z.object({ name: z.string().trim().min(1).max(120), date: zDate }).passthrough();
export const ProjectIn = z.object({
  id: zId,
  key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,9}$/, "Key: 2–10 letters/digits, starting with a letter"),
  name: z.string().trim().min(1).max(120),
  icon: z.string().max(40).default("folder"),
  color: z.string().max(20).default("indigo"),
  status: z.enum(["planning", "active", "risk", "hold", "complete"]).default("planning"),
  team: zRef,
  lead: zRef,
  due: zDate,
  start: zDate,
  fav: z.boolean().optional(),
  members: z.array(zId).max(500).default([]),
  desc: z.string().max(5000).default(""),
  milestones: z.array(Milestone).max(100).default([]),
  private: z.boolean().default(false),
  archived: z.boolean().optional(),
  archivedAt: zMs,
});
const PROJECT_KNOWN = [...Object.keys(ProjectIn.shape), "last"];

export async function putProject(db: Db, ctx: Ctx, raw: unknown, opts: { log?: boolean } = {}) {
  assertWriter(ctx);
  const v = ProjectIn.parse(raw);
  const extra = splitExtra(raw, PROJECT_KNOWN);
  const exists = await ownedByWorkspace(db, "projects", v.id, ctx.workspaceId);
  if (exists) await assertProjectAccess(db, ctx, v.id, true);
  if (v.team) await assertTeam(db, ctx, v.team);
  await assertMembers(db, ctx.workspaceId, [v.lead, ...v.members]);
  if (v.start && v.due && v.due < v.start) throw badRequest("Due date is before the start date");

  const archivedAt = v.archived ? toTs(v.archivedAt) ?? new Date() : null;
  const members = [...new Set(v.members)];
  if (!exists && !members.includes(ctx.user.id)) members.push(ctx.user.id);

  if (exists) {
    const [prev] = await db<{ isPrivate: boolean; leadId: string | null }[]>`SELECT is_private, lead_id FROM projects WHERE id = ${v.id}`;
    if (prev.isPrivate !== v.private && !atLeast(ctx.role, "admin") && prev.leadId !== ctx.user.id)
      throw forbidden("Only admins or the project lead can change project privacy");
    await db`
      UPDATE projects SET key = ${v.key}, name = ${v.name}, icon = ${v.icon}, color = ${v.color}, status = ${v.status},
        team_id = ${v.team}, lead_id = ${v.lead}, start_date = ${v.start}, due_date = ${v.due}, is_private = ${v.private},
        description = ${v.desc}, milestones = ${db.json(v.milestones as never)}, extra = ${db.json(extra as never)},
        archived_at = CASE WHEN ${archivedAt}::timestamptz IS NULL THEN NULL ELSE coalesce(archived_at, ${archivedAt}) END
      WHERE id = ${v.id}`;
  } else {
    const [{ pos }] = await db<{ pos: number }[]>`SELECT coalesce(max(position), 0) + 1 AS pos FROM projects WHERE workspace_id = ${ctx.workspaceId}`;
    await db`
      INSERT INTO projects (id, workspace_id, key, name, icon, color, status, team_id, lead_id, start_date, due_date,
        is_private, description, milestones, extra, position, archived_at, created_by)
      VALUES (${v.id}, ${ctx.workspaceId}, ${v.key}, ${v.name}, ${v.icon}, ${v.color}, ${v.status}, ${v.team}, ${v.lead},
        ${v.start}, ${v.due}, ${v.private}, ${v.desc}, ${db.json(v.milestones as never)}, ${db.json(extra as never)},
        ${pos}, ${archivedAt}, ${ctx.user.id})`;
    if (opts.log) await logActivity(db, ctx, { verb: "created project", projectId: v.id });
  }
  await db`DELETE FROM project_members WHERE project_id = ${v.id} AND user_id <> ALL(${members}::text[])`;
  if (members.length)
    await db`INSERT INTO project_members (project_id, user_id) SELECT ${v.id}, unnest(${members}::text[]) ON CONFLICT DO NOTHING`;
  await setFavorite(db, ctx, "project", v.id, v.fav);
  return v.id;
}

export async function deleteProject(db: Db, ctx: Ctx, id: string) {
  await assertProjectAccess(db, ctx, id, true);
  const [p] = await db<{ leadId: string | null; createdBy: string | null }[]>`SELECT lead_id, created_by FROM projects WHERE id = ${id}`;
  if (!atLeast(ctx.role, "admin") && p.leadId !== ctx.user.id && p.createdBy !== ctx.user.id)
    throw forbidden("Only admins or the project lead can delete a project");
  await db`DELETE FROM favorites WHERE entity_type = 'task' AND entity_id IN (SELECT id FROM tasks WHERE project_id = ${id})`;
  await db`DELETE FROM favorites WHERE entity_type = 'project' AND entity_id = ${id}`;
  await db`DELETE FROM projects WHERE id = ${id}`;
  await auditCtx(db, ctx, "project.deleted", { type: "project", id });
}

export async function setProjectOrder(db: Db, ctx: Ctx, raw: unknown) {
  assertWriter(ctx);
  const ids = z.array(zId).max(2000).parse(raw);
  if (!ids.length) return;
  await db`
    UPDATE projects p SET position = o.ord
    FROM unnest(${ids}::text[]) WITH ORDINALITY AS o(id, ord)
    WHERE p.id = o.id AND ${visibleProjects(db, ctx)}`;
}

/* ================================================================== tasks */
const AttachmentIn = z
  .object({
    id: zId,
    name: z.string().min(1).max(255),
    type: z.string().max(20).default("file"),
    size: z.union([z.string().max(40), z.number()]).optional(),
    by: zRef,
    at: zMs,
  })
  .passthrough();

export const TaskIn = z.object({
  id: zId,
  key: z.string().max(24).regex(/^[A-Z][A-Z0-9]{1,9}-\d{1,9}$/, "Invalid task key").optional().or(z.literal("")),
  project: zId,
  title: z.string().trim().min(1).max(300),
  status: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/).default("todo"), // a workspace status id
  assignee: zRef,
  assignedBy: zRef,                               // a member id, or an "Assigned by" option id (ab-…)
  assignedAt: zDate,                              // filled with today when assigned (database trigger)
  priority: z.enum(["urgent", "high", "medium", "low", "none"]).default("none"),
  due: zDate,
  start: zDate,
  labels: z.array(z.string().max(40)).max(30).default([]),
  parent: zRef,                                   // parent task id: sub-tasks are tasks (up to 5 levels)
  subtasks: z.array(z.unknown()).optional(),     // legacy checklist field from older clients: ignored
  depth: z.number().int().optional(),              // derived from the parent chain by the database: ignored
  attachments: z.array(AttachmentIn).max(200).optional(),
  deps: z.array(zId).max(100).default([]),
  desc: z.string().max(200_000).default(""),
  estimate: z.union([z.string().max(20), z.number(), z.null()]).optional().transform((v) => (v == null || v === "" ? null : String(v))),
  created: zMs,
  updated: zMs,
  order: z.number().finite().optional(),
  fav: z.boolean().optional(),
  recur: z.string().max(40).nullable().optional(),
  completedAt: zMs,
  archived: z.boolean().optional(),
  archivedAt: zMs,
  createdBy: zRef,
});
const TASK_KNOWN = Object.keys(TaskIn.shape);

type PrevTask = { status: string; assigneeId: string | null; projectId: string; title: string; key: string; createdBy: string | null; archivedAt: Date | null; parentId: string | null };

export async function putTask(db: Db, ctx: Ctx, raw: unknown, opts: { log?: boolean } = {}) {
  assertWriter(ctx);
  const v = TaskIn.parse(raw);
  const extra = splitExtra(raw, TASK_KNOWN);
  const exists = await ownedByWorkspace(db, "tasks", v.id, ctx.workspaceId);
  let prev: PrevTask | undefined;
  if (exists) {
    [prev] = await db<PrevTask[]>`SELECT status, assignee_id, project_id, title, key, created_by, archived_at, parent_id FROM tasks WHERE id = ${v.id}`;
    await assertProjectAccess(db, ctx, prev.projectId, true);
  }
  await assertProjectAccess(db, ctx, v.project, true);
  await assertMembers(db, ctx.workspaceId, [v.assignee]);
  // fields a client didn't send keep their stored value (older clients, partial REST updates)
  const sent = (k: string) => !!raw && typeof raw === "object" && k in (raw as object);
  const keepBy = !sent("assignedBy"), keepAt = !sent("assignedAt");
  // assigned by: an option of this workspace or a member of it; anything else (e.g. deleted meanwhile) is cleared
  let byUser: string | null = null, byOption: string | null = null;
  if (v.assignedBy && ASSIGNER_RE.test(v.assignedBy)) {
    const [o] = await db`SELECT 1 FROM workspace_assigners WHERE workspace_id = ${ctx.workspaceId} AND id = ${v.assignedBy}`;
    if (o) byOption = v.assignedBy;
  } else if (v.assignedBy) {
    const [m] = await db`SELECT 1 FROM workspace_members WHERE workspace_id = ${ctx.workspaceId} AND user_id = ${v.assignedBy}`;
    if (m) byUser = v.assignedBy;
  }
  const statuses = await workspaceStatuses(db, ctx.workspaceId);
  const st = statuses.find((s) => s.id === v.status);
  if (!st) throw badRequest(`Unknown status "${v.status}"`);
  if (v.labels.length) { // unknown labels (e.g. deleted meanwhile) are dropped
    const known = new Set((await db<{ id: string }[]>`SELECT id FROM workspace_labels WHERE workspace_id = ${ctx.workspaceId}`).map((r) => r.id));
    v.labels = v.labels.filter((l) => known.has(l));
  }

  // parent: same workspace; a sub-task moved on its own to another project leaves its parent (becomes top level)
  let parent = v.parent ?? null;
  if (parent) {
    const [p] = await db<{ projectId: string }[]>`SELECT project_id FROM tasks WHERE id = ${parent} AND workspace_id = ${ctx.workspaceId}`;
    if (!p) throw badRequest("The parent task doesn't exist");
    if (p.projectId !== v.project) {
      if (prev && prev.parentId === parent) parent = null;
      else throw badRequest("A sub-task must be in the same project as its parent");
    }
  }
  const start = v.start && v.due && v.start > v.due ? v.due : v.start;
  const archivedAt = v.archived ? toTs(v.archivedAt) ?? new Date() : null;
  const desc = v.desc ? cleanHtml(v.desc) : "";

  // deps must point to tasks in the same workspace (silently drop dangling ones)
  const deps = v.deps.length
    ? (await db<{ id: string }[]>`SELECT id FROM tasks WHERE workspace_id = ${ctx.workspaceId} AND id IN ${db(v.deps)} AND id <> ${v.id}`).map((r) => r.id)
    : [];

  if (prev) {
    let key = v.key || prev.key;
    if (prev.projectId !== v.project) {
      // moving to another project issues a fresh key in that project
      const [{ k }] = await db<{ k: string }[]>`
        UPDATE projects SET task_seq = task_seq + 3 WHERE id = ${v.project} RETURNING key || '-' || task_seq AS k`;
      key = k;
    }
    await db`
      UPDATE tasks SET project_id = ${v.project}, key = ${key}, title = ${v.title}, description = ${desc},
        status = ${v.status}, priority = ${v.priority}, assignee_id = ${v.assignee},
        assigned_by_user = CASE WHEN ${keepBy} THEN assigned_by_user ELSE ${byUser} END,
        assigned_by_option = CASE WHEN ${keepBy} THEN assigned_by_option ELSE ${byOption} END,
        assigned_at = CASE WHEN ${keepAt} THEN assigned_at ELSE ${v.assignedAt}::date END, start_date = ${start}, due_date = ${v.due},
        estimate = ${v.estimate}, recur = ${v.recur ?? null}, labels = ${v.labels}, deps = ${deps},
        extra = ${db.json(extra as never)}, position = coalesce(${v.order ?? null}, position), parent_id = ${parent},
        archived_at = CASE WHEN ${archivedAt}::timestamptz IS NULL THEN NULL ELSE coalesce(archived_at, ${archivedAt}) END
      WHERE id = ${v.id}`;
  } else {
    const created = toTs(v.created) ?? new Date();
    const order = v.order ?? (await db<{ n: number }[]>`SELECT coalesce(max(position), 0) + 1 AS n FROM tasks WHERE project_id = ${v.project}`)[0].n;
    await db`
      INSERT INTO tasks (id, workspace_id, project_id, key, title, description, status, priority, assignee_id, created_by,
        assigned_by_user, assigned_by_option, assigned_at,
        start_date, due_date, estimate, recur, labels, deps, extra, position, archived_at, created_at, parent_id)
      VALUES (${v.id}, ${ctx.workspaceId}, ${v.project}, ${v.key || null}, ${v.title}, ${desc}, ${v.status}, ${v.priority},
        ${v.assignee}, ${ctx.user.id}, ${byUser}, ${byOption}, ${v.assignedAt}, ${start}, ${v.due}, ${v.estimate}, ${v.recur ?? null}, ${v.labels}, ${deps},
        ${db.json(extra as never)}, ${order}, ${archivedAt}, ${created}, ${parent})`;
    if (opts.log) await logActivity(db, ctx, { verb: "created", taskId: v.id, projectId: v.project });
  }

  // ---- archiving a task archives its sub-tasks; restoring it restores the ones archived with it
  if (prev && !prev.archivedAt && archivedAt) {
    await db`
      WITH RECURSIVE sub AS (SELECT id FROM tasks WHERE parent_id = ${v.id} UNION ALL SELECT t.id FROM tasks t JOIN sub ON t.parent_id = sub.id)
      UPDATE tasks SET archived_at = coalesce(archived_at, ${archivedAt}) WHERE id IN (SELECT id FROM sub)`;
  } else if (prev?.archivedAt && !archivedAt) {
    await db`
      WITH RECURSIVE sub AS (SELECT id FROM tasks WHERE parent_id = ${v.id} UNION ALL SELECT t.id FROM tasks t JOIN sub ON t.parent_id = sub.id)
      UPDATE tasks SET archived_at = NULL WHERE id IN (SELECT id FROM sub) AND archived_at = ${prev.archivedAt}`;
  }

  // ---- attachments: metadata records for files the SPA attached; detach removed ones
  if (v.attachments) {
    const keep = v.attachments.map((a) => a.id);
    await db`UPDATE files SET task_id = NULL WHERE task_id = ${v.id} AND id <> ALL(${keep}::text[])`;
    for (const a of v.attachments) await upsertFileMeta(db, ctx, { ...a, project: v.project, task: v.id });
  }

  await setFavorite(db, ctx, "task", v.id, v.fav);

  // ---- notifications
  const ref = `${v.title}`;
  if (v.assignee && v.assignee !== prev?.assigneeId)
    await notify(db, ctx, [v.assignee], {
      type: "assign", text: "assigned you", taskId: v.id, projectId: v.project,
      snippet: [v.due ? `Due ${v.due}` : null, v.priority !== "none" ? `${cap(v.priority)} priority` : null].filter(Boolean).join(" · ") || ref,
    });
  if (prev && prev.status !== v.status) {
    const label = st.name;
    const was = statuses.find((s) => s.id === prev.status);
    const completed = st.category === "done" && was?.category !== "done";
    if (opts.log) await logActivity(db, ctx, { verb: completed ? "completed" : "moved", taskId: v.id, projectId: v.project, extra: completed ? "" : `to ${label}` });
    const watchers = [prev.createdBy, v.assignee];
    await notify(db, ctx, watchers, {
      type: "update", text: completed ? "completed" : `moved to ${label}`, taskId: v.id, projectId: v.project,
      snippet: completed ? v.title : `${was?.name ?? prev.status} → ${label}`,
    });
  }
  return v.id;
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export async function deleteTask(db: Db, ctx: Ctx, id: string) {
  // already gone (e.g. removed with its parent in the same batch): nothing to do
  if (!(await db`SELECT 1 FROM tasks WHERE id = ${id} AND workspace_id = ${ctx.workspaceId}`).length) return;
  await taskProject(db, ctx, id, true);
  // the whole branch goes (sub-tasks cascade); clean references to every task in it
  const branch = (await db<{ id: string }[]>`
    WITH RECURSIVE b AS (SELECT id FROM tasks WHERE id = ${id} UNION ALL SELECT t.id FROM tasks t JOIN b ON t.parent_id = b.id)
    SELECT id FROM b`).map((r) => r.id);
  await db`DELETE FROM favorites WHERE entity_type = 'task' AND entity_id IN ${db(branch)}`;
  for (const bid of branch) await db`UPDATE tasks SET deps = array_remove(deps, ${bid}) WHERE workspace_id = ${ctx.workspaceId} AND ${bid} = ANY(deps)`;
  await db`DELETE FROM tasks WHERE id = ${id}`;
}

/* ================================================================== comments */
export const CommentIn = z.object({
  id: zId,
  task: zId,
  by: zRef,
  at: zMs,
  text: z.string().trim().min(1).max(20_000),
  re: z.record(z.string().max(16), z.array(zId)).default({}),
  edited: zMs,
});

export async function putComment(db: Db, ctx: Ctx, raw: unknown) {
  const v = CommentIn.parse(raw);
  const extra = splitExtra(raw, Object.keys(CommentIn.shape));
  const projectId = await taskProject(db, ctx, v.task); // guests may comment on tasks they can see
  const [cur] = await db<{ authorId: string | null; body: string; reactions: Record<string, string[]>; taskId: string }[]>`
    SELECT author_id, body, reactions, task_id FROM comments WHERE id = ${v.id}`;
  const text = plain(v.text);

  if (cur) {
    if (cur.taskId !== v.task) throw conflict("That id is already in use");
    // Reactions: a user may only add/remove their own id under each emoji.
    const reactions = mergeReactions(cur.reactions, v.re, ctx.user.id);
    const editing = text !== cur.body;
    if (editing && cur.authorId !== ctx.user.id) throw forbidden("You can only edit your own comments");
    await db`UPDATE comments SET body = ${text}, reactions = ${db.json(reactions as never)}, extra = ${db.json(extra as never)},
               edited_at = CASE WHEN ${editing} THEN now() ELSE edited_at END WHERE id = ${v.id}`;
    return v.id;
  }

  const reactions = mergeReactions({}, v.re, ctx.user.id);
  await db`
    INSERT INTO comments (id, task_id, author_id, body, reactions, extra, created_at)
    VALUES (${v.id}, ${v.task}, ${ctx.user.id}, ${text}, ${db.json(reactions as never)}, ${db.json(extra as never)},
            ${toTs(v.at) ?? new Date()})`;

  const [t] = await db<{ assigneeId: string | null; createdBy: string | null; title: string }[]>`
    SELECT assignee_id, created_by, title FROM tasks WHERE id = ${v.task}`;
  const mentioned = await mentionedUserIds(db, ctx.workspaceId, text);
  await notify(db, ctx, mentioned, { type: "mention", text: "mentioned you in", snippet: text, taskId: v.task, projectId });
  const others = [t.assigneeId, t.createdBy].filter((x) => x && !mentioned.includes(x));
  await notify(db, ctx, others, { type: "comment", text: "commented on", snippet: text, taskId: v.task, projectId });
  return v.id;
}

function mergeReactions(cur: Record<string, string[]>, next: Record<string, string[]>, me: string) {
  const out: Record<string, string[]> = {};
  for (const emoji of new Set([...Object.keys(cur), ...Object.keys(next)])) {
    const others = (cur[emoji] ?? []).filter((u) => u !== me);
    const mine = (next[emoji] ?? []).includes(me);
    const list = mine ? [...others, me] : others;
    if (list.length) out[emoji] = list;
  }
  return out;
}

export async function deleteComment(db: Db, ctx: Ctx, id: string) {
  const [c] = await db<{ authorId: string | null; taskId: string }[]>`SELECT author_id, task_id FROM comments WHERE id = ${id}`;
  if (!c) throw notFound("Comment");
  await taskProject(db, ctx, c.taskId);
  if (c.authorId !== ctx.user.id && !atLeast(ctx.role, "admin")) throw forbidden("You can only delete your own comments");
  await db`DELETE FROM comments WHERE id = ${id}`;
}

/* ================================================================== files (metadata) */
export const FileIn = z.object({
  id: zId,
  project: zRef,
  task: zRef,
  name: z.string().trim().min(1).max(255),
  type: z.string().max(20).default("file"),
  size: z.union([z.string().max(40), z.number()]).optional(),
  by: zRef,
  at: zMs,
});

async function upsertFileMeta(db: Db, ctx: Ctx, raw: unknown) {
  const v = FileIn.parse(raw);
  if (v.project) await assertProjectAccess(db, ctx, v.project, true);
  else assertWriter(ctx);
  const [cur] = await db<{ workspaceId: string; storageKey: string | null }[]>`SELECT workspace_id, storage_key FROM files WHERE id = ${v.id}`;
  if (cur && cur.workspaceId !== ctx.workspaceId) throw conflict("That id is already in use");
  const sizeLabel = typeof v.size === "number" ? "" : (v.size ?? "");
  const sizeBytes = typeof v.size === "number" ? v.size : null;
  if (cur) {
    await db`UPDATE files SET name = ${v.name}, project_id = ${v.project}, task_id = ${v.task} WHERE id = ${v.id}`;
  } else {
    await db`
      INSERT INTO files (id, workspace_id, project_id, task_id, uploaded_by, name, kind, size_label, size_bytes, created_at)
      VALUES (${v.id}, ${ctx.workspaceId}, ${v.project}, ${v.task}, ${ctx.user.id}, ${v.name}, ${v.type}, ${sizeLabel},
              ${sizeBytes}, ${toTs(v.at) ?? new Date()})`;
  }
  return v.id;
}
export const putFile = upsertFileMeta;

export async function deleteFile(db: Db, ctx: Ctx, id: string): Promise<string | null> {
  const [f] = await db<{ uploadedBy: string | null; projectId: string | null; storageKey: string | null; workspaceId: string }[]>`
    SELECT uploaded_by, project_id, storage_key, workspace_id FROM files WHERE id = ${id}`;
  if (!f || f.workspaceId !== ctx.workspaceId) throw notFound("File");
  if (f.projectId) await assertProjectAccess(db, ctx, f.projectId, true);
  else assertWriter(ctx);
  await db`DELETE FROM files WHERE id = ${id}`;
  return f.storageKey;
}

/* ================================================================== events */
export const EventIn = z.object({
  id: zId,
  title: z.string().trim().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  project: zRef,
});

export async function putEvent(db: Db, ctx: Ctx, raw: unknown) {
  const v = EventIn.parse(raw);
  const extra = splitExtra(raw, Object.keys(EventIn.shape));
  if (v.project) await assertProjectAccess(db, ctx, v.project, true);
  else assertWriter(ctx);
  await ownedByWorkspace(db, "events", v.id, ctx.workspaceId);
  await db`
    INSERT INTO events (id, workspace_id, project_id, title, date, time, extra, created_by)
    VALUES (${v.id}, ${ctx.workspaceId}, ${v.project}, ${v.title}, ${v.date}, ${v.time ?? null}, ${db.json(extra as never)}, ${ctx.user.id})
    ON CONFLICT (id) DO UPDATE SET project_id = excluded.project_id, title = excluded.title, date = excluded.date,
      time = excluded.time, extra = excluded.extra
    WHERE events.workspace_id = ${ctx.workspaceId}`;
  return v.id;
}

export async function deleteEvent(db: Db, ctx: Ctx, id: string) {
  assertWriter(ctx);
  await db`DELETE FROM events e USING projects p WHERE e.id = ${id} AND e.workspace_id = ${ctx.workspaceId}
           AND (e.project_id IS NULL OR (p.id = e.project_id AND ${visibleProjects(db, ctx)}))`;
  await db`DELETE FROM events WHERE id = ${id} AND workspace_id = ${ctx.workspaceId} AND project_id IS NULL`;
}

/* ================================================================== saved views (own) */
export const ViewIn = z.object({
  id: zId,
  project: zRef,
  name: z.string().trim().min(1).max(80),
  type: z.string().max(20).default("list"),
  filters: z.array(z.unknown()).max(50).default([]),
});

export async function putView(db: Db, ctx: Ctx, raw: unknown) {
  const v = ViewIn.parse(raw);
  const extra = splitExtra(raw, Object.keys(ViewIn.shape));
  if (v.project) await assertProjectAccess(db, ctx, v.project);
  const r = await db`
    INSERT INTO saved_views (id, workspace_id, user_id, project_id, name, type, filters, extra)
    VALUES (${v.id}, ${ctx.workspaceId}, ${ctx.user.id}, ${v.project}, ${v.name}, ${v.type}, ${db.json(v.filters as never)}, ${db.json(extra as never)})
    ON CONFLICT (id) DO UPDATE SET project_id = excluded.project_id, name = excluded.name, type = excluded.type,
      filters = excluded.filters, extra = excluded.extra
    WHERE saved_views.user_id = ${ctx.user.id}
    RETURNING id`;
  if (!r.length) throw conflict("That id is already in use");
  return v.id;
}

export async function deleteView(db: Db, ctx: Ctx, id: string) {
  await db`DELETE FROM saved_views WHERE id = ${id} AND user_id = ${ctx.user.id}`;
}

/* ================================================================== activity (append-only) */
export const ActivityIn = z.object({
  id: zId,
  by: zRef,
  verb: z.string().trim().min(1).max(80),
  task: zRef,
  project: zRef,
  at: zMs,
  extra: z.string().max(500).default(""),
});

export async function putActivity(db: Db, ctx: Ctx, raw: unknown) {
  const v = ActivityIn.parse(raw);
  if (v.project) await assertProjectAccess(db, ctx, v.project);
  const taskId = v.task ? ((await db`SELECT 1 FROM tasks WHERE id = ${v.task} AND workspace_id = ${ctx.workspaceId}`).length ? v.task : null) : null;
  // The actor is always the caller, whatever the client claims.
  await logActivity(db, ctx, { id: v.id, verb: v.verb, taskId, projectId: v.project, extra: v.extra, at: toTs(v.at) ?? undefined });
  return v.id;
}

/* ================================================================== notifications (own) */
export const NotifIn = z.object({ id: zId, read: z.boolean().optional() }).passthrough();

export async function putNotification(db: Db, ctx: Ctx, raw: unknown) {
  const v = NotifIn.parse(raw);
  if (v.read === undefined) return v.id;
  await db`UPDATE notifications SET read_at = CASE WHEN ${v.read} THEN coalesce(read_at, now()) ELSE NULL END
           WHERE id = ${v.id} AND user_id = ${ctx.user.id}`;
  return v.id;
}

export async function deleteNotification(db: Db, ctx: Ctx, id: string) {
  await db`DELETE FROM notifications WHERE id = ${id} AND user_id = ${ctx.user.id}`;
}

/* ================================================================== workspace + personal settings */
export const WorkspaceIn = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]?$/, "Use lowercase letters, numbers and dashes"),
  c: zColorHex.optional(),
  brand: z.boolean().optional(),
});

export async function updateWorkspace(db: Db, ctx: Ctx, raw: unknown) {
  assertAdmin(ctx);
  const v = WorkspaceIn.parse(raw);
  await db`UPDATE workspaces SET name = ${v.name}, url = ${v.url}, color = coalesce(${v.c ?? null}, color),
             brand = coalesce(${v.brand ?? null}, brand) WHERE id = ${ctx.workspaceId}`;
  await auditCtx(db, ctx, "workspace.updated", { type: "workspace", id: ctx.workspaceId }, { name: v.name, url: v.url });
}

export async function updatePlan(db: Db, ctx: Ctx, raw: unknown) {
  if (ctx.role !== "owner") throw forbidden("Only the owner can change the plan");
  const plan = z.enum(["Free", "Team", "Business", "Enterprise"]).parse(raw);
  await db`UPDATE workspaces SET plan = ${plan} WHERE id = ${ctx.workspaceId}`;
  await auditCtx(db, ctx, "workspace.plan_changed", { type: "workspace", id: ctx.workspaceId }, { plan });
}

const PrefsIn = z.record(z.string().max(40), z.unknown()).refine((o) => JSON.stringify(o).length < 16_000, "Preferences too large");

export async function updatePrefs(db: Db, ctx: Ctx, raw: unknown) {
  const v = PrefsIn.parse(raw);
  const { name, title, ...rest } = v as Record<string, unknown>;
  await db`UPDATE users SET prefs = ${db.json(rest as never)},
             name = coalesce(${typeof name === "string" && name.trim() ? name.trim().slice(0, 120) : null}, name),
             title = coalesce(${typeof title === "string" ? title.slice(0, 120) : null}, title)
           WHERE id = ${ctx.user.id}`;
}

export async function updateNotifPrefs(db: Db, ctx: Ctx, raw: unknown) {
  const v = z.record(z.string().max(40), z.boolean()).parse(raw);
  await db`UPDATE users SET notif_prefs = ${db.json(v as never)} WHERE id = ${ctx.user.id}`;
}

export async function updateRecentSearches(db: Db, ctx: Ctx, raw: unknown) {
  const v = z.array(z.string().max(200)).max(20).parse(raw);
  await db`UPDATE users SET recent_searches = ${v} WHERE id = ${ctx.user.id}`;
}

/** 2FA is never toggled by a data sync: it requires enrollment / re-authentication (see /api/auth/2fa). */
export async function updateTfa(db: Db, ctx: Ctx, raw: unknown) {
  const v = z.boolean().parse(raw);
  const [u] = await db<{ on: boolean }[]>`SELECT totp_enabled_at IS NOT NULL AS on FROM users WHERE id = ${ctx.user.id}`;
  if (u.on !== v)
    throw new ApiError(400, "use_2fa_setup", v ? "Set up two-factor authentication with an authenticator app first" : "Turn off two-factor authentication from Security settings (requires a code)");
}

export async function revokeSession(db: Db, ctx: Ctx, id: string) {
  await db`UPDATE sessions SET revoked_at = now() WHERE id = ${id} AND user_id = ${ctx.user.id} AND revoked_at IS NULL`;
  await auditCtx(db, ctx, "auth.session_revoked", { type: "session", id });
}
