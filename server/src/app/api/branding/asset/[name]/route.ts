import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { route, type RouteCtx } from "@/lib/http";
import { branding } from "@/lib/platform";
import { monogram, wordmark } from "@/lib/brand-assets";
import { notFound } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Public brand images. Uploaded files win; otherwise artwork is generated from the brand name and colour. */
export const GET = route(async (req: NextRequest, { params }: RouteCtx<{ name: string }>) => {
  const { name } = await params;
  if (!["logo", "logo_dark", "icon", "favicon"].includes(name)) throw notFound("Asset");
  const order = name === "logo_dark" ? ["logo_dark", "logo"] : name === "favicon" ? ["favicon", "icon"] : [name];
  const rows = await sql()<{ name: string; mimeType: string; data: Buffer; sha256: string }[]>`
    SELECT name, mime_type, data, sha256 FROM platform_assets WHERE name = ANY(${order})`.catch(() => []);
  const hit = order.map((n) => rows.find((r) => r.name === n)).find(Boolean);
  const headers: Record<string, string> = { "cache-control": "public, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" };
  if (hit) {
    const etag = `"${hit.sha256.slice(0, 16)}"`;
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(new Uint8Array(hit.data), { headers: { ...headers, "content-type": hit.mimeType, etag } });
  }
  const b = await branding();
  const svg = name === "logo" ? wordmark(b.productName, b.primaryColor) : name === "logo_dark" ? wordmark(b.productName, b.primaryColor, "#f5f5f4") : monogram(b.productName, b.primaryColor);
  return new Response(svg, { headers: { ...headers, "content-type": "image/svg+xml; charset=utf-8" } });
});
