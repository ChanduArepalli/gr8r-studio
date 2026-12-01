import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { rateLimit } from "@/lib/auth";
import { notFound } from "@/lib/errors";
import { sendTemplate } from "@/lib/mailer";

/** Sends the "system.test" template through this provider only (no fallback) and records the result. */
export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const a = await requireSuperAdmin(req);
  const { id } = await params;
  await rateLimit(`mailtest:${a.user.id}`, 20, 10 * 60_000);
  const { to } = await body(req, z.object({ to: z.string().email().optional() }));
  const [p] = await sql()<{ name: string }[]>`SELECT name FROM email_providers WHERE id = ${id}`;
  if (!p) throw notFound("Email provider");
  const r = await sendTemplate("system.test", to ?? a.user.email, { providerName: p.name }, { providerId: id });
  await sql()`UPDATE email_providers SET last_test_at = now(), last_test_ok = ${r.delivered}, last_error = ${r.error?.slice(0, 500) ?? null} WHERE id = ${id}`;
  return json(r, r.delivered ? 200 : 502);
});
