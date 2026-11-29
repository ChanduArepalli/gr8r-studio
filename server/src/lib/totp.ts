import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import QRCode from "qrcode";
import type { Db } from "./db";
import { decrypt, encrypt, sha256 } from "./crypto";

/* RFC 4648 base32 + RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — what every authenticator app expects. */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(buf: Buffer) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function unbase32(s: string) {
  const clean = s.replace(/=+$/, "").replace(/\s/g, "").toUpperCase();
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("invalid base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function hotp(secret: Buffer, counter: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const code = (h.readUInt32BE(off) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}
export const totpAt = (secretB32: string, ms = Date.now()) => hotp(unbase32(secretB32), Math.floor(ms / 30_000));

/** Returns the matched time step (±1 step drift) or null. */
export function verifyTotp(secretB32: string, code: string, ms = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(ms / 30_000);
  const secret = unbase32(secretB32);
  for (const d of [0, -1, 1]) {
    const c = hotp(secret, step + d);
    if (timingSafeEqual(Buffer.from(c), Buffer.from(code))) return step + d;
  }
  return null;
}

export function newSecret() {
  return base32(randomBytes(20));
}

export async function enrollment(email: string, secret: string) {
  const issuer = process.env.TOTP_ISSUER || (await (await import("./platform")).branding()).productName;
  const url = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
  const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { secret, otpauthUrl: url, qrDataUrl: `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString("base64")}` };
}

export function newRecoveryCodes(n = 10) {
  const codes = Array.from({ length: n }, () => {
    const s = base32(randomBytes(8)).slice(0, 10).toLowerCase();
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
  return { codes, hashes: codes.map((c) => sha256(c)) };
}

/**
 * Checks a TOTP code (with replay protection) or a one-time recovery code for a user with 2FA on.
 * Consumes the recovery code / records the step on success.
 */
export async function checkSecondFactor(db: Db, userId: string, input: { code?: string; recoveryCode?: string }) {
  const [u] = await db<{ totpSecretEnc: string | null; totpLastStep: string | null; recoveryCodes: string[] }[]>`
    SELECT totp_secret_enc, totp_last_step, recovery_codes FROM users WHERE id = ${userId} FOR UPDATE`;
  if (!u?.totpSecretEnc) return { ok: false as const, reason: "not_enabled" };
  if (input.code) {
    const step = verifyTotp(decrypt(u.totpSecretEnc), input.code.replace(/\s/g, ""));
    if (step === null || (u.totpLastStep && step <= Number(u.totpLastStep))) return { ok: false as const, reason: "invalid_code" };
    await db`UPDATE users SET totp_last_step = ${step} WHERE id = ${userId}`;
    return { ok: true as const, method: "totp" };
  }
  if (input.recoveryCode) {
    const h = sha256(input.recoveryCode.trim().toLowerCase());
    if (!u.recoveryCodes.includes(h)) return { ok: false as const, reason: "invalid_code" };
    await db`UPDATE users SET recovery_codes = array_remove(recovery_codes, ${h}) WHERE id = ${userId}`;
    return { ok: true as const, method: "recovery" };
  }
  return { ok: false as const, reason: "missing_code" };
}

export { encrypt as encryptSecret, decrypt as decryptSecret };
