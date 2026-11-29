import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/auth";
import { Email } from "@/lib/schemas";
import { issueToken } from "@/lib/tokens";
import { sendMail, appUrl } from "@/lib/mailer";

/** Always answers 200 so the endpoint cannot be used to discover accounts. */
export const POST = route(async (req: NextRequest) => {
  await rateLimit(`forgot:${clientIp(req)}`, 10, 60 * 60_000);
  const { email } = await body(req, z.object({ email: Email }));
  const [u] = await sql()<{ id: string }[]>`SELECT id FROM users WHERE email = ${email} AND password_hash IS NOT NULL`;
  if (u) {
    const token = await issueToken(sql(), u.id, "reset", 2);
    await sendMail({ to: email, subject: "Reset your password", text: "We received a request to reset your password. The link expires in 2 hours. If you didn't ask for this, you can ignore this email.", linkLabel: "Choose a new password", link: `${appUrl()}/#reset?token=${token}` });
  }
  return json({ ok: true });
});
