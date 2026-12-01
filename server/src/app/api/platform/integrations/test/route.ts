import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireSuperAdmin, branding } from "@/lib/platform";
import { deliver } from "@/lib/integrations";

/** Sends a sample event to one connection (saved settings): { target: "<connection id>" }. */
export const POST = route(async (req: NextRequest) => {
  const a = await requireSuperAdmin(req);
  const { target } = await body(req, z.object({ target: z.string().min(1).max(40) }));
  const b = await branding();
  const results = await deliver(sql(), {
    id: `test-${Date.now()}`, event: "test", at: new Date().toISOString(), workspace: { id: "test", name: b.companyName },
    actor: { id: a.user.id, name: a.user.name, email: a.user.email }, project: null, task: null,
    summary: `sent a test message from ${b.productName}`,
  }, target);
  if (!results.length) return json({ ok: false, results: [{ target, ok: false, status: null, error: "Save the connection first" }] }, 404);
  const ok = results.length > 0 && results.every((r) => r.ok);
  return json({ ok, results }, ok ? 200 : 502);
});
