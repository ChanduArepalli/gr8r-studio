import type { NextRequest } from "next/server";
import { z } from "zod";
import { body, json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { sendMail, appUrl } from "@/lib/mailer";
import { rateLimit } from "@/lib/auth";

/** Sends a branded test email with the saved settings. */
export const POST = route(async (req: NextRequest) => {
  const a = await requireSuperAdmin(req);
  await rateLimit(`mailtest:${a.user.id}`, 10, 10 * 60_000);
  const { to } = await body(req, z.object({ to: z.string().email().optional() }));
  const r = await sendMail({ to: to ?? a.user.email, subject: "Test email", text: "Email delivery is configured correctly. This message was sent from the platform console.", linkLabel: "Open the app", link: appUrl() });
  return json(r, r.delivered || r.provider === "log" ? 200 : 502);
});
