import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { issueToken } from "@/lib/tokens";
import { sendMail, appUrl } from "@/lib/mailer";

export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`verify:${a.user.id}`, 5, 60 * 60_000);
  const token = await issueToken(sql(), a.user.id, "verify", 48);
  await sendMail({ to: a.user.email, subject: "Confirm your email address", text: "Please confirm this is your email address.", linkLabel: "Confirm email", link: `${appUrl()}/#verify?token=${token}` });
  return json({ ok: true });
});
