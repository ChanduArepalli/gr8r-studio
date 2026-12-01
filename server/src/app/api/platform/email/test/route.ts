import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { sendTemplate } from "@/lib/mailer";
import { rateLimit } from "@/lib/auth";

/** Sends the test template through the "system" module route (with fallback). */
export const POST = route(async (req: NextRequest) => {
  const a = await requireSuperAdmin(req);
  await rateLimit(`mailtest:${a.user.id}`, 20, 10 * 60_000);
  const { to } = await body(req, z.object({ to: z.string().email().optional() }));
  const r = await sendTemplate("system.test", to ?? a.user.email, { providerName: "the System route" });
  return json(r, r.delivered || r.status === "logged" ? 200 : 502);
});
