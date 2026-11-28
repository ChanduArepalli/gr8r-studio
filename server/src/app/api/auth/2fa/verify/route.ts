import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { body, route } from "@/lib/http";
import { rateLimit } from "@/lib/auth";
import { ApiError } from "@/lib/errors";
import { checkSecondFactor } from "@/lib/totp";
import { readMfaToken, signedIn } from "@/lib/session";
import { audit } from "@/lib/audit";
import { counters } from "@/lib/metrics";

/** Second step of sign-in: { mfaToken, code } or { mfaToken, recoveryCode }. */
export const POST = route(async (req: NextRequest) => {
  const v = await body(req, z.object({ mfaToken: z.string().min(20), code: z.string().max(12).optional(), recoveryCode: z.string().max(20).optional() }));
  const { userId, method } = await readMfaToken(v.mfaToken);
  await rateLimit(`mfa:${userId}`, 8, 15 * 60_000);
  const [u] = await sql()<{ id: string; email: string; name: string }[]>`SELECT id, email, name FROM users WHERE id = ${userId} AND deleted_at IS NULL`;
  if (!u) throw new ApiError(401, "mfa_expired", "Your sign-in attempt expired. Start again.");

  // The user row is locked (replay protection) only inside this transaction; all audit writes
  // happen on the same connection or after commit, never on a second connection meanwhile.
  const out = await tx(async (t) => {
    const r = await checkSecondFactor(t, userId, v);
    if (!r.ok) return { ok: false as const };
    if (r.method === "recovery") await audit(t, { actor: { id: u.id, email: u.email }, action: "auth.recovery_code_used" });
    const [{ left }] = await t<{ left: number }[]>`SELECT cardinality(recovery_codes) AS left FROM users WHERE id = ${userId}`;
    return { ok: true as const, res: await signedIn(req, t, u, `${method}+${r.method}`, { recoveryCodesLeft: left }) };
  });
  if (!out.ok) {
    counters.logins.inc({ method: "totp", result: "fail" });
    await audit(null, { actor: { id: u.id, email: u.email }, action: "auth.mfa_failed" });
    throw new ApiError(401, "invalid_code", "That code didn't match. Try again.");
  }
  return out.res;
});
