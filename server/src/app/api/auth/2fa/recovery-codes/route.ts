import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { checkSecondFactor, newRecoveryCodes } from "@/lib/totp";
import { audit } from "@/lib/audit";

/** Replaces all recovery codes (requires a current TOTP code). */
export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`2fa:${a.user.id}`, 10, 15 * 60_000);
  const { code } = await body(req, z.object({ code: z.string() }));
  const codes = await tx(async (t) => {
    const r = await checkSecondFactor(t, a.user.id, { code });
    if (!r.ok) throw new ApiError(400, r.reason, "That code didn't match");
    const rc = newRecoveryCodes();
    await t`UPDATE users SET recovery_codes = ${rc.hashes} WHERE id = ${a.user.id}`;
    await audit(t, { actor: { id: a.user.id, email: a.user.email }, action: "user.recovery_codes_regenerated" });
    return rc.codes;
  });
  return json({ recoveryCodes: codes });
});
