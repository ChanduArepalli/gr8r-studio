import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/auth";
import { Email } from "@/lib/schemas";
import { issueToken } from "@/lib/tokens";
import { sendTemplate, appUrl } from "@/lib/mailer";

/** Always answers 200 so the endpoint cannot be used to discover accounts. */
export const POST = route(async (req: NextRequest) => {
  await rateLimit(`forgot:${clientIp(req)}`, 10, 60 * 60_000);
  const { email } = await body(req, z.object({ email: Email }));
  const [u] = await sql()<{ id: string; name: string }[]>`SELECT id, name FROM users WHERE email = ${email} AND password_hash IS NOT NULL AND deleted_at IS NULL`;
  if (u) {
    const token = await issueToken(sql(), u.id, "reset", 2);
    await sendTemplate("auth.password_reset", email, { name: u.name, link: `${appUrl()}/#reset?token=${token}`, expiresIn: "2 hours" });
  }
  return json({ ok: true });
});
