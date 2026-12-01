import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { hashPassword } from "@/lib/auth";
import { consumeToken } from "@/lib/tokens";
import { Password } from "@/lib/schemas";
import { securityAlert } from "@/lib/security-mail";
import { audit } from "@/lib/audit";

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.object({ token: z.string().min(10).max(200), password: Password }));
  const hash = await hashPassword(v.password);
  const uid = await tx(async (t) => {
    const userId = await consumeToken(t, v.token, "reset");
    await t`UPDATE users SET password_hash = ${hash}, email_verified_at = coalesce(email_verified_at, now()) WHERE id = ${userId}`;
    await t`UPDATE sessions SET revoked_at = now() WHERE user_id = ${userId} AND revoked_at IS NULL`; // sign out everywhere
    await audit(t, { actor: { id: userId }, action: "user.password_reset", targetType: "user", targetId: userId });
    return userId;
  });
  void securityAlert("security.password_changed", uid);
  return json({ ok: true });
});
