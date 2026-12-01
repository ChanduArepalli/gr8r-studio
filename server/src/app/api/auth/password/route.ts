import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { hashPassword, requireAuth, verifyPassword } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { Password } from "@/lib/schemas";
import { securityAlert } from "@/lib/security-mail";
import { audit } from "@/lib/audit";

export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  const v = await body(req, z.object({ current: z.string().min(1), next: Password }));
  const [u] = await sql()<{ passwordHash: string }[]>`SELECT password_hash FROM users WHERE id = ${a.user.id}`;
  if (!(await verifyPassword(v.current, u.passwordHash))) throw new ApiError(400, "invalid_password", "Current password is incorrect");
  await sql()`UPDATE users SET password_hash = ${await hashPassword(v.next)} WHERE id = ${a.user.id}`;
  await sql()`UPDATE sessions SET revoked_at = now() WHERE user_id = ${a.user.id} AND id <> ${a.sessionId} AND revoked_at IS NULL`;
  await audit(null, { actor: { id: a.user.id, email: a.user.email }, action: "user.password_changed", targetType: "user", targetId: a.user.id });
  void securityAlert("security.password_changed", a.user.id);
  return json({ ok: true });
});
