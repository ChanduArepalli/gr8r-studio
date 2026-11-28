import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { json, query, route } from "@/lib/http";
import { assertProjectAccess, assertWriter, requireWorkspace, taskProject, visibleProjects } from "@/lib/access";
import { toFile, humanSize } from "@/lib/model";
import { badRequest, ApiError } from "@/lib/errors";
import { env } from "@/lib/env";
import { putBlob, deleteBlob, fileKind } from "@/lib/storage";
import { logActivity } from "@/lib/activity";
import { genId } from "@/lib/resources";
import { notifyChange } from "@/lib/handlers";
import { counters } from "@/lib/metrics";

export const runtime = "nodejs";

const Q = z.object({ project: z.string().optional(), task: z.string().optional() });

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const q = query(req, Q);
  const db = sql();
  const rows = await db`
    SELECT f.id, f.project_id, f.task_id, f.name, f.kind, f.size_label, f.size_bytes, f.uploaded_by, f.created_at, f.storage_key, f.mime_type
    FROM files f LEFT JOIN projects p ON p.id = f.project_id
    WHERE f.workspace_id = ${ctx.workspaceId} AND (f.project_id IS NULL OR ${visibleProjects(db, ctx)})
      ${q.project ? db`AND f.project_id = ${q.project}` : db``} ${q.task ? db`AND f.task_id = ${q.task}` : db``}
    ORDER BY f.created_at DESC LIMIT 1000`;
  return json({ files: rows.map((r) => toFile(r as never)) });
});

/**
 * multipart/form-data upload: fields `file` (one or many), optional `project`, `task`, and `id`
 * (client-generated id, so the SPA can keep its optimistic record).
 */
export const POST = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  assertWriter(ctx);
  const ct = req.headers.get("content-type") ?? "";
  if (!ct.includes("multipart/form-data")) throw badRequest("Send the file as multipart/form-data");
  const max = env().MAX_UPLOAD_MB * 1024 * 1024;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > max * 10) throw new ApiError(413, "too_large", `Uploads are limited to ${env().MAX_UPLOAD_MB} MB per file`);

  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (!files.length) throw badRequest("No file in the `file` field");
  let projectId = (form.get("project") as string) || null;
  const taskId = (form.get("task") as string) || null;
  const ids = form.getAll("id").map(String);
  const log = form.get("log") !== "0"; // the SPA records its own activity entry
  const db = sql();
  if (taskId) projectId = await taskProject(db, ctx, taskId, true);
  else if (projectId) await assertProjectAccess(db, ctx, projectId, true);

  const stored: { key: string }[] = [];
  try {
    const out = await tx(async (t) => {
      const res = [];
      for (const [i, f] of files.entries()) {
        if (f.size > max) throw new ApiError(413, "too_large", `${f.name} is larger than ${env().MAX_UPLOAD_MB} MB`);
        const blob = await putBlob(new Uint8Array(await f.arrayBuffer()), f.type || "application/octet-stream");
        stored.push(blob);
        const id = ids[i] && /^[A-Za-z0-9_-]{1,64}$/.test(ids[i]) ? ids[i] : genId("f");
        const name = f.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 255) || "file";
        const [row] = await t`
          INSERT INTO files (id, workspace_id, project_id, task_id, uploaded_by, name, kind, mime_type, size_bytes, size_label, storage_key, sha256)
          VALUES (${id}, ${ctx.workspaceId}, ${projectId}, ${taskId}, ${ctx.user.id}, ${name}, ${fileKind(name)},
                  ${f.type || "application/octet-stream"}, ${f.size}, ${humanSize(f.size)}, ${blob.key}, ${blob.sha256})
          ON CONFLICT (id) DO UPDATE SET storage_key = excluded.storage_key, sha256 = excluded.sha256, size_bytes = excluded.size_bytes,
            size_label = excluded.size_label, mime_type = excluded.mime_type
          WHERE files.workspace_id = ${ctx.workspaceId} AND files.storage_key IS NULL
          RETURNING id, project_id, task_id, name, kind, size_label, size_bytes, uploaded_by, created_at, storage_key, mime_type`;
        if (!row) throw new ApiError(409, "conflict", "That file id is already in use");
        if (taskId && log) await logActivity(t, ctx, { verb: "added a file to", taskId, projectId, extra: name });
        res.push(toFile(row as never));
      }
      return res;
    });
    counters.uploads.inc(files.reduce((n, f) => n + f.size, 0));
    void notifyChange(ctx, ["files"]);
    return json({ files: out }, 201);
  } catch (e) {
    await Promise.all(stored.map((b) => deleteBlob(b.key)));
    throw e;
  }
});
