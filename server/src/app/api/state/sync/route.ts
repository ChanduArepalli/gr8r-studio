import type { NextRequest } from "next/server";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { SyncBody, applySync } from "@/lib/sync";
import { deleteBlob } from "@/lib/storage";
import { notifyChange } from "@/lib/handlers";
import { counters } from "@/lib/metrics";

/**
 * Batch write endpoint used by the SPA store. Body: { ops: [{op:'put'|'del', c, id, v} | {op:'set', c, v}] }
 * Response: { applied, rejected[], invites[] } — when `rejected` is non-empty the client reloads /api/state.
 */
export const POST = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const { ops } = await body(req, SyncBody);
  const res = await tx((t) => applySync(t, ctx, ops));
  await Promise.all(res.deletedBlobs.map(deleteBlob));
  for (const op of ops) counters.syncOps.inc({ collection: op.c, op: op.op, result: "received" });
  if (res.rejected.length) counters.syncOps.inc({ collection: "*", op: "*", result: "rejected" }, res.rejected.length);
  if (res.applied) void notifyChange(ctx, [...new Set(ops.map((o) => o.c))]);
  const { deletedBlobs: _, ...out } = res;
  return json(out);
});
