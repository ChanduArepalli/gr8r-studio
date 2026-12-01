import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { notFound } from "@/lib/errors";
import { sampleData, templateDef } from "@/lib/email-templates";
import { renderTemplate } from "@/lib/mailer";

/** Renders the template (optionally unsaved edits) with sample data, inside the layout. */
export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ key: string }>) => {
  await requireSuperAdmin(req);
  const { key } = await params;
  const d = templateDef(key);
  if (!d) throw notFound("Email template");
  const v = await body(req, z.object({ subject: z.string().max(300).optional(), html: z.string().max(100_000).optional(), text: z.string().max(50_000).optional() }));
  const data = d.key === "layout.base" ? { content: "<p>This is where each email's content appears.</p>", subject: "Sample subject" } : sampleData(d);
  return json(await renderTemplate(sql(), key, data, v));
});
