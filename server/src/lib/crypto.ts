import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for secrets at rest (TOTP seeds, OIDC client secrets).
 * ENCRYPTION_KEY: 32 random bytes, base64 (openssl rand -base64 32). Falls back to a key derived
 * from JWT_SECRET so development works, but production should set its own key.
 */
function key(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  if (raw) {
    const b = Buffer.from(raw, "base64");
    if (b.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded");
    return b;
  }
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DERIVED_ENCRYPTION_KEY !== "true")
    throw new Error("Set ENCRYPTION_KEY in production (openssl rand -base64 32)");
  return createHash("sha256").update("gr8r-enc:" + (process.env.JWT_SECRET ?? "")).digest();
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decrypt(enc: string): string {
  const [v, iv, tag, data] = enc.split(".");
  if (v !== "v1") throw new Error("Unknown ciphertext version");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
