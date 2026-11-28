import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { route, type RouteCtx } from "@/lib/http";
import { requireWorkspace, visibleProjects } from "@/lib/access";
import { readBlob } from "@/lib/storage";
import { ApiError, notFound } from "@/lib/errors";

export const runtime = "nodejs";

export const GET = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const ctx = await requireWorkspace(req);
  const db = sql();
  const [f] = await db<{ name: string; mimeType: string | null; storageKey: string | null }[]>`
    SELECT f.name, f.mime_type, f.storage_key FROM files f LEFT JOIN projects p ON p.id = f.project_id
    WHERE f.id = ${id} AND f.workspace_id = ${ctx.workspaceId} AND (f.project_id IS NULL OR ${visibleProjects(db, ctx)})`;
  if (!f) throw notFound("File");
  if (!f.storageKey) throw new ApiError(404, "no_content", "This file has no stored content (metadata only)");
  const blob = await readBlob(f.storageKey);
  const inline = req.nextUrl.searchParams.get("inline") === "1" && /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(f.mimeType ?? "");
  return new Response(blob.stream, {
    headers: {
      "content-type": inline ? f.mimeType! : "application/octet-stream",
      "content-length": String(blob.size),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=300",
    },
  });
});
