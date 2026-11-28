import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { rateLimit, requireAuth } from "@/lib/auth";
import { conflict } from "@/lib/errors";
import { encryptSecret, enrollment, newSecret } from "@/lib/totp";

/** Starts enrollment: returns a new secret, otpauth:// URL and QR code (as an SVG data URL). */
export const POST = route(async (req: NextRequest) => {
  const a = await requireAuth(req);
  await rateLimit(`2fa-setup:${a.user.id}`, 10, 60 * 60_000);
  const [u] = await sql()`SELECT totp_enabled_at FROM users WHERE id = ${a.user.id}`;
  if (u.totpEnabledAt) throw conflict("Two-factor authentication is already on");
  const secret = newSecret();
  await sql()`UPDATE users SET totp_pending_enc = ${encryptSecret(secret)} WHERE id = ${a.user.id}`;
  return json(await enrollment(a.user.email, secret));
});
