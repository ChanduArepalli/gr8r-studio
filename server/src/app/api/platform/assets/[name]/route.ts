import type { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { sql } from "@/lib/db";
import { json, noContent, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin, settingsChanged } from "@/lib/platform";
import { ASSET_TYPES, safeSvg } from "@/lib/brand-assets";
import { audit } from "@/lib/audit";
import { ApiError, badRequest, notFound } from "@/lib/errors";

type P = RouteCtx<{ name: string }>;
const NAMES = ["logo", "logo_dark", "icon", "favicon"];

/** Upload a brand image: multipart field `file` (PNG, JPEG, SVG, WebP or ICO, max 1 MB). */
export const POST = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const { name } = await params;
  if (!NAMES.includes(name)) throw notFound("Asset");
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw badRequest("Send the image in the `file` field");
  if (f.size > 1024 * 1024) throw new ApiError(413, "too_large", "Brand images are limited to 1 MB");
  const type = f.type || (f.name.endsWith(".svg") ? "image/svg+xml" : "");
  if (!(ASSET_TYPES as readonly string[]).includes(type)) throw badRequest("Use PNG, JPEG, SVG, WebP or ICO");
  const data = Buffer.from(await f.arrayBuffer());
  if (type === "image/svg+xml" && !safeSvg(data.toString("utf8"))) throw badRequest("This SVG contains scripts or embedded content and can't be used");
  const sha = createHash("sha256").update(data).digest("hex");
  await sql()`INSERT INTO platform_assets (name, mime_type, data, sha256, updated_by) VALUES (${name}, ${type}, ${data}, ${sha}, ${a.user.id})
              ON CONFLICT (name) DO UPDATE SET mime_type = excluded.mime_type, data = excluded.data, sha256 = excluded.sha256,
                updated_by = excluded.updated_by, updated_at = now()`;
  await audit(null, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.asset_uploaded", targetType: "asset", targetId: name, metadata: { type, bytes: data.length } });
  await settingsChanged();
  return json({ name, type, bytes: data.length, url: `/api/branding/asset/${name}?v=${sha.slice(0, 12)}` }, 201);
});

/** Reverts to the generated default artwork. */
export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const { name } = await params;
  await sql()`DELETE FROM platform_assets WHERE name = ${name}`;
  await audit(null, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.asset_removed", targetType: "asset", targetId: name });
  await settingsChanged();
  return noContent();
});
