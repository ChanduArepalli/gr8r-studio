import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { env } from "@/lib/env";
import { body, json, route } from "@/lib/http";
import { clientIp, createSession, hashPassword, rateLimit, setSessionCookie } from "@/lib/auth";
import { conflict, forbidden } from "@/lib/errors";
import { Email, Name, Password } from "@/lib/schemas";
import { issueToken } from "@/lib/tokens";
import { sendMail, appUrl } from "@/lib/mailer";
import { audit } from "@/lib/audit";

const Body = z.object({ name: Name, email: Email, password: Password });

export const POST = route(async (req: NextRequest) => {
  await rateLimit(`register:${clientIp(req)}`, 10, 60 * 60_000);
  const v = await body(req, Body);
  const hash = await hashPassword(v.password);
  const out = await tx(async (t) => {
    const [existing] = await t<{ id: string; passwordHash: string | null }[]>`SELECT id, password_hash FROM users WHERE email = ${v.email}`;
    if (existing?.passwordHash) throw conflict("An account with this email already exists");
    if (env().SIGNUP_MODE === "invite" && !existing) throw forbidden("Sign-up is by invitation only");
    const [u] = existing
      ? await t<{ id: string }[]>`UPDATE users SET name = ${v.name}, password_hash = ${hash} WHERE id = ${existing.id} RETURNING id`
      : await t<{ id: string }[]>`INSERT INTO users (email, name, password_hash, title) VALUES (${v.email}, ${v.name}, ${hash}, 'Member') RETURNING id`;
    const token = await issueToken(t, u.id, "verify", 48);
    await audit(t, { actor: { id: u.id, email: v.email }, action: "user.registered", targetType: "user", targetId: u.id });
    const s = await createSession(t, u.id, req);
    return { userId: u.id, token, s };
  });
  await sendMail({ to: v.email, subject: "Verify your email for gr8r studio", text: "Confirm your address", link: `${appUrl()}/#verify?token=${out.token}` });
  const res = json({ user: { id: out.userId, name: v.name, email: v.email }, verificationRequired: true }, 201);
  setSessionCookie(res, out.s.token, out.s.expires);
  return res;
});
