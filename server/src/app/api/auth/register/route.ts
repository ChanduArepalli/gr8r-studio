import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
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
    if (!existing) {
      const { platform, signupMode } = await import("@/lib/platform");
      if ((await signupMode()) === "invite") throw forbidden("Sign-up is by invitation only");
      const domains = (await platform()).settings.general.allowedSignupDomains;
      if (domains.length && !domains.includes(v.email.split("@")[1])) throw forbidden("Sign-up is limited to approved email domains");
    }
    const [u] = existing
      ? await t<{ id: string }[]>`UPDATE users SET name = ${v.name}, password_hash = ${hash} WHERE id = ${existing.id} RETURNING id`
      : await t<{ id: string }[]>`INSERT INTO users (email, name, password_hash, title) VALUES (${v.email}, ${v.name}, ${hash}, 'Member') RETURNING id`;
    const token = await issueToken(t, u.id, "verify", 48);
    const { maybeBootstrapSuperAdmin } = await import("@/lib/platform");
    if (await maybeBootstrapSuperAdmin(t, u.id, v.email))
      await audit(t, { workspaceId: null, actor: { id: u.id, email: v.email }, action: "platform.superadmin_granted", targetType: "user", targetId: u.id, metadata: { via: "bootstrap" } });
    await audit(t, { actor: { id: u.id, email: v.email }, action: "user.registered", targetType: "user", targetId: u.id });
    const s = await createSession(t, u.id, req);
    return { userId: u.id, token, s };
  });
  await sendMail({ to: v.email, subject: "Confirm your email address", text: `Hi ${v.name}, welcome! Please confirm this is your email address.`, linkLabel: "Confirm email", link: `${appUrl()}/#verify?token=${out.token}` });
  const res = json({ user: { id: out.userId, name: v.name, email: v.email }, verificationRequired: true }, 201);
  setSessionCookie(res, out.s.token, out.s.expires);
  return res;
});
