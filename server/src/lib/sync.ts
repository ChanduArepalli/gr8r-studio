/**
 * Applies a batch of changes computed by the SPA (diff of S.data since the last successful sync).
 * Each op runs in its own savepoint: one rejected op never blocks the others. The client
 * re-fetches /api/state whenever something is rejected, so the server stays the source of truth.
 */
import { z, ZodError } from "zod";
import type { Tx } from "./db";
import type { Ctx } from "./access";
import { ApiError } from "./errors";
import { fromPg } from "./http";
import * as d from "./domain";
import { sendTemplate, appUrl } from "./mailer";

const COLLECTIONS = ["labels", "statuses", "assigners", "teams", "members", "projects", "tasks", "comments", "files", "events", "savedViews", "activity", "notifs", "sessions"] as const;
const SCALARS = ["ws", "plan", "projOrder", "recentSearches", "tfa", "notifPrefs", "prefs"] as const;
type Collection = (typeof COLLECTIONS)[number];
type Scalar = (typeof SCALARS)[number];

export const SyncBody = z.object({
  ops: z
    .array(
      z.discriminatedUnion("op", [
        z.object({ op: z.literal("put"), c: z.enum(COLLECTIONS), id: d.zId, v: z.record(z.string(), z.unknown()) }),
        z.object({ op: z.literal("del"), c: z.enum(COLLECTIONS), id: d.zId }),
        z.object({ op: z.literal("set"), c: z.enum(SCALARS), v: z.unknown() }),
      ]),
    )
    .max(2000),
});
export type SyncOp = z.infer<typeof SyncBody>["ops"][number];

const PUT_ORDER: Collection[] = ["labels", "statuses", "assigners", "teams", "members", "projects", "tasks", "files", "comments", "events", "savedViews", "activity", "notifs"];
const DEL_ORDER: Collection[] = ["notifs", "activity", "savedViews", "events", "comments", "files", "tasks", "projects", "members", "teams", "sessions", "labels", "statuses", "assigners"]; // statuses last: their tasks were moved by earlier puts

type Result = {
  applied: number;
  rejected: { c: string; id?: string; op: string; code: string; message: string }[];
  invites: { id: string; email: string; link: string; emailed: boolean }[];
  deletedBlobs: string[];
};

/** Orders task puts so a parent created in the same batch is written before its sub-tasks. */
function parentsFirst<T extends { id: string; v: Record<string, unknown> }>(list: T[]): T[] {
  const byId = new Map(list.map((o) => [o.id, o]));
  const out: T[] = [];
  const done = new Set<string>();
  const visit = (o: T, depth: number) => {
    if (done.has(o.id) || depth > 8) return;
    const p = typeof o.v?.parent === "string" ? byId.get(o.v.parent) : undefined;
    if (p && !done.has(p.id)) visit(p, depth + 1);
    done.add(o.id);
    out.push(o);
  };
  for (const o of list) visit(o, 0);
  return out;
}

export async function applySync(t: Tx, ctx: Ctx, ops: SyncOp[]): Promise<Result> {
  const res: Result = { applied: 0, rejected: [], invites: [], deletedBlobs: [] };
  // Each op runs on its own savepoint's connection handle: a database error then rolls back only that
  // op (queries issued on the outer handle would poison the whole transaction at COMMIT).
  const run = async (op: SyncOp, fn: (db: Tx) => Promise<unknown>) => {
    try {
      await t.savepoint(async (sp) => {
        await fn(sp as unknown as Tx);
      });
      res.applied++;
    } catch (e) {
      const id = "id" in op ? op.id : undefined;
      if (e instanceof ApiError) res.rejected.push({ c: op.c, id, op: op.op, code: e.code, message: e.message });
      else if (e instanceof ZodError)
        res.rejected.push({ c: op.c, id, op: op.op, code: "validation_failed", message: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      else {
        const pe = e as { code?: string; message: string; hint?: string };
        const mapped = fromPg(pe);
        if (mapped?.code === "invalid_tree") res.rejected.push({ c: op.c, id, op: op.op, code: mapped.code, message: mapped.message });
        else {
          console.error("[sync] op failed", op.c, op.op, id, pe.message);
          res.rejected.push({ c: op.c, id, op: op.op, code: pe.code ?? "error", message: pe.code === "23505" ? "Duplicate value" : "Could not save this change" });
        }
      }
    }
  };

  const puts = ops.filter((o): o is Extract<SyncOp, { op: "put" }> => o.op === "put");
  const dels = ops.filter((o): o is Extract<SyncOp, { op: "del" }> => o.op === "del");
  const sets = ops.filter((o): o is Extract<SyncOp, { op: "set" }> => o.op === "set");

  for (const c of PUT_ORDER) {
    for (const op of c === "tasks" ? parentsFirst(puts.filter((o) => o.c === c)) : puts.filter((o) => o.c === c)) {
      const v: Record<string, unknown> = { ...op.v, id: op.id };
      await run(op, async (db) => {
        switch (c) {
          case "labels": return d.putLabel(db, ctx, v);
          case "assigners": return d.putAssigner(db, ctx, v);
          case "statuses": return d.putStatus(db, ctx, v);
          case "teams": return d.putTeam(db, ctx, v);
          case "members": {
            const r = await d.putMember(db, ctx, v);
            if (r.inviteToken) {
              const email = String(v.email).toLowerCase();
              const link = `${appUrl()}/#accept-invite?token=${r.inviteToken}`;
              const [w] = await db<{ name: string }[]>`SELECT name FROM workspaces WHERE id = ${ctx.workspaceId}`;
              const sent = await sendTemplate("invitations.member_invite", email, { inviterName: ctx.user.name, workspaceName: w.name, role: String(v.role ?? "Member"), link }, { workspaceId: ctx.workspaceId });
              // the link goes back to the inviting admin too, so it can be copied when email isn't set up
              res.invites.push({ id: r.id, email, link, emailed: sent.delivered });
            }
            return;
          }
          case "projects": return d.putProject(db, ctx, v);
          case "tasks": return d.putTask(db, ctx, v);
          case "files": return d.putFile(db, ctx, v);
          case "comments": return d.putComment(db, ctx, v);
          case "events": return d.putEvent(db, ctx, v);
          case "savedViews": return d.putView(db, ctx, v);
          case "activity": return d.putActivity(db, ctx, v);
          case "notifs": return d.putNotification(db, ctx, v);
        }
      });
    }
  }

  for (const op of sets) {
    await run(op, async (db) => {
      switch (op.c as Scalar) {
        case "ws": return d.updateWorkspace(db, ctx, op.v);
        case "plan": return d.updatePlan(db, ctx, op.v);
        case "projOrder": return d.setProjectOrder(db, ctx, op.v);
        case "recentSearches": return d.updateRecentSearches(db, ctx, op.v);
        case "tfa": return d.updateTfa(db, ctx, op.v);
        case "notifPrefs": return d.updateNotifPrefs(db, ctx, op.v);
        case "prefs": return d.updatePrefs(db, ctx, op.v);
      }
    });
  }

  for (const c of DEL_ORDER) {
    for (const op of dels.filter((o) => o.c === c)) {
      await run(op, async (db) => {
        switch (c) {
          case "labels": return d.deleteLabel(db, ctx, op.id);
          case "assigners": return d.deleteAssigner(db, ctx, op.id);
          case "statuses": return d.deleteStatus(db, ctx, op.id);
          case "teams": return d.deleteTeam(db, ctx, op.id);
          case "members": return d.removeMember(db, ctx, op.id);
          case "projects": return d.deleteProject(db, ctx, op.id);
          case "tasks": return d.deleteTask(db, ctx, op.id);
          case "files": {
            const key = await d.deleteFile(db, ctx, op.id);
            if (key) res.deletedBlobs.push(key);
            return;
          }
          case "comments": return d.deleteComment(db, ctx, op.id);
          case "events": return d.deleteEvent(db, ctx, op.id);
          case "savedViews": return d.deleteView(db, ctx, op.id);
          case "notifs": return d.deleteNotification(db, ctx, op.id);
          case "sessions": return d.revokeSession(db, ctx, op.id);
          case "activity": return; // activity is append-only; ignore client-side pruning
        }
      });
    }
  }
  return res;
}
