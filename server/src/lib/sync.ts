/**
 * Applies a batch of changes computed by the SPA (diff of S.data since the last successful sync).
 * Each op runs in its own savepoint: one rejected op never blocks the others. The client
 * re-fetches /api/state whenever something is rejected, so the server stays the source of truth.
 */
import { z, ZodError } from "zod";
import type { Tx } from "./db";
import type { Ctx } from "./access";
import { ApiError } from "./errors";
import * as d from "./domain";
import { sendTemplate, appUrl } from "./mailer";

const COLLECTIONS = ["teams", "members", "projects", "tasks", "comments", "files", "events", "savedViews", "activity", "notifs", "sessions"] as const;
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

const PUT_ORDER: Collection[] = ["teams", "members", "projects", "tasks", "files", "comments", "events", "savedViews", "activity", "notifs"];
const DEL_ORDER: Collection[] = ["notifs", "activity", "savedViews", "events", "comments", "files", "tasks", "projects", "members", "teams", "sessions"];

type Result = {
  applied: number;
  rejected: { c: string; id?: string; op: string; code: string; message: string }[];
  invites: { id: string; email: string; link: string }[];
  deletedBlobs: string[];
};

export async function applySync(t: Tx, ctx: Ctx, ops: SyncOp[]): Promise<Result> {
  const res: Result = { applied: 0, rejected: [], invites: [], deletedBlobs: [] };
  const run = async (op: SyncOp, fn: () => Promise<unknown>) => {
    try {
      await t.savepoint(async () => {
        await fn();
      });
      res.applied++;
    } catch (e) {
      const id = "id" in op ? op.id : undefined;
      if (e instanceof ApiError) res.rejected.push({ c: op.c, id, op: op.op, code: e.code, message: e.message });
      else if (e instanceof ZodError)
        res.rejected.push({ c: op.c, id, op: op.op, code: "validation_failed", message: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      else {
        const pe = e as { code?: string; message?: string };
        console.error("[sync] op failed", op.c, op.op, id, pe.message);
        res.rejected.push({ c: op.c, id, op: op.op, code: pe.code ?? "error", message: pe.code === "23505" ? "Duplicate value" : "Could not save this change" });
      }
    }
  };

  const puts = ops.filter((o): o is Extract<SyncOp, { op: "put" }> => o.op === "put");
  const dels = ops.filter((o): o is Extract<SyncOp, { op: "del" }> => o.op === "del");
  const sets = ops.filter((o): o is Extract<SyncOp, { op: "set" }> => o.op === "set");

  for (const c of PUT_ORDER) {
    for (const op of puts.filter((o) => o.c === c)) {
      const v: Record<string, unknown> = { ...op.v, id: op.id };
      await run(op, async () => {
        switch (c) {
          case "teams": return d.putTeam(t, ctx, v);
          case "members": {
            const r = await d.putMember(t, ctx, v);
            if (r.inviteToken) {
              const email = String(v.email).toLowerCase();
              const link = `${appUrl()}/#accept-invite?token=${r.inviteToken}`;
              res.invites.push({ id: r.id, email, link });
              const [w] = await t<{ name: string }[]>`SELECT name FROM workspaces WHERE id = ${ctx.workspaceId}`;
              await sendTemplate("invitations.member_invite", email, { inviterName: ctx.user.name, workspaceName: w.name, role: String(v.role ?? "Member"), link }, { workspaceId: ctx.workspaceId });
            }
            return;
          }
          case "projects": return d.putProject(t, ctx, v);
          case "tasks": return d.putTask(t, ctx, v);
          case "files": return d.putFile(t, ctx, v);
          case "comments": return d.putComment(t, ctx, v);
          case "events": return d.putEvent(t, ctx, v);
          case "savedViews": return d.putView(t, ctx, v);
          case "activity": return d.putActivity(t, ctx, v);
          case "notifs": return d.putNotification(t, ctx, v);
        }
      });
    }
  }

  for (const op of sets) {
    await run(op, async () => {
      switch (op.c as Scalar) {
        case "ws": return d.updateWorkspace(t, ctx, op.v);
        case "plan": return d.updatePlan(t, ctx, op.v);
        case "projOrder": return d.setProjectOrder(t, ctx, op.v);
        case "recentSearches": return d.updateRecentSearches(t, ctx, op.v);
        case "tfa": return d.updateTfa(t, ctx, op.v);
        case "notifPrefs": return d.updateNotifPrefs(t, ctx, op.v);
        case "prefs": return d.updatePrefs(t, ctx, op.v);
      }
    });
  }

  for (const c of DEL_ORDER) {
    for (const op of dels.filter((o) => o.c === c)) {
      await run(op, async () => {
        switch (c) {
          case "teams": return d.deleteTeam(t, ctx, op.id);
          case "members": return d.removeMember(t, ctx, op.id);
          case "projects": return d.deleteProject(t, ctx, op.id);
          case "tasks": return d.deleteTask(t, ctx, op.id);
          case "files": {
            const key = await d.deleteFile(t, ctx, op.id);
            if (key) res.deletedBlobs.push(key);
            return;
          }
          case "comments": return d.deleteComment(t, ctx, op.id);
          case "events": return d.deleteEvent(t, ctx, op.id);
          case "savedViews": return d.deleteView(t, ctx, op.id);
          case "notifs": return d.deleteNotification(t, ctx, op.id);
          case "sessions": return d.revokeSession(t, ctx, op.id);
          case "activity": return; // activity is append-only; ignore client-side pruning
        }
      });
    }
  }
  return res;
}
