import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { rateLimit } from "@/lib/auth";
import { badRequest, notFound } from "@/lib/errors";
import { LAYOUT, sampleData, templateDef } from "@/lib/email-templates";
import { sendTemplate } from "@/lib/mailer";

/** Sends the saved template with sample data through the module's providers. */
export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ key: string }>) => {
  const a = await requireSuperAdmin(req);
  const { key } = await params;
  const d = templateDef(key);
  if (!d) throw notFound("Email template");
  if (d.key === LAYOUT.key) throw badRequest("Send a test of any template to see the layout");
  await rateLimit(`mailtest:${a.user.id}`, 20, 10 * 60_000);
  const { to } = await body(req, z.object({ to: z.string().email().optional() }));
  const r = await sendTemplate(key, to ?? a.user.email, { ...sampleData(d), name: a.user.name });
  return json(r, r.delivered || r.status === "logged" || r.status === "skipped" ? 200 : 502);
});
