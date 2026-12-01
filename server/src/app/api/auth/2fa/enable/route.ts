import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { decryptSecret, newRecoveryCodes, verifyTotp } from "@/lib/totp";
import { audit } from "@/lib/audit";
import { securityAlert } from "@/lib/security-mail";

/** Confirms enrollment with a first code. Returns 10 one-time recovery codes (shown once). */
export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`2fa:${a.user.id}`, 10, 15 * 60_000);
  const { code } = await body(req, z.object({ code: z.string().min(6).max(10) }));
  const codes = await tx(async (t) => {
    const [u] = await t<{ totpPendingEnc: string | null }[]>`SELECT totp_pending_enc FROM users WHERE id = ${a.user.id} FOR UPDATE`;
    if (!u.totpPendingEnc) throw new ApiError(400, "no_enrollment", "Start two-factor setup first");
    const step = verifyTotp(decryptSecret(u.totpPendingEnc), code.replace(/\s/g, ""));
    if (step === null) throw new ApiError(400, "invalid_code", "That code didn't match. Check the time on your phone and try again.");
    const rc = newRecoveryCodes();
    await t`UPDATE users SET totp_secret_enc = totp_pending_enc, totp_pending_enc = NULL, totp_enabled_at = now(),
              totp_last_step = ${step}, recovery_codes = ${rc.hashes} WHERE id = ${a.user.id}`;
    // other sessions were authenticated without the second factor: end them
    await t`UPDATE sessions SET revoked_at = now() WHERE user_id = ${a.user.id} AND id <> ${a.sessionId} AND revoked_at IS NULL`;
    await audit(t, { actor: { id: a.user.id, email: a.user.email }, action: "user.2fa_enabled", targetType: "user", targetId: a.user.id });
    return rc.codes;
  });
  void securityAlert("security.two_factor_changed", a.user.id, { action: "turned on" });
  return json({ enabled: true, recoveryCodes: codes });
});
