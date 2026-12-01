import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { ApiError, forbidden } from "@/lib/errors";
import { checkSecondFactor } from "@/lib/totp";
import { audit } from "@/lib/audit";
import { securityAlert } from "@/lib/security-mail";

/** Turns 2FA off. Requires a current code (or a recovery code) and no workspace policy requiring it. */
export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`2fa:${a.user.id}`, 10, 15 * 60_000);
  const v = await body(req, z.object({ code: z.string().optional(), recoveryCode: z.string().optional() }));
  await tx(async (t) => {
    const req2fa = await t`
      SELECT w.name FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = ${a.user.id} AND m.status = 'active' AND (w.settings #>> '{security,require2fa}')::boolean LIMIT 1`;
    if (req2fa.length) throw forbidden(`${req2fa[0].name} requires two-factor authentication`);
    const r = await checkSecondFactor(t, a.user.id, v);
    if (!r.ok) throw new ApiError(400, r.reason, r.reason === "not_enabled" ? "Two-factor authentication is not on" : "That code didn't match");
    await t`UPDATE users SET totp_secret_enc = NULL, totp_pending_enc = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
              recovery_codes = '{}' WHERE id = ${a.user.id}`;
    await audit(t, { actor: { id: a.user.id, email: a.user.email }, action: "user.2fa_disabled", targetType: "user", targetId: a.user.id });
  });
  void securityAlert("security.two_factor_changed", a.user.id, { action: "turned off" });
  return json({ enabled: false });
});
