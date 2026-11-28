import { createHash, randomBytes } from "node:crypto";
import type { Db } from "./db";
import { ApiError } from "./errors";

export type TokenPurpose = "verify" | "reset" | "invite";
const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** Creates a single-use token. Only its hash is stored. */
export async function issueToken(db: Db, userId: string, purpose: TokenPurpose, ttlHours: number) {
  const token = randomBytes(32).toString("base64url");
  // a new token of the same purpose invalidates older ones
  await db`UPDATE auth_tokens SET used_at = now() WHERE user_id = ${userId} AND purpose = ${purpose} AND used_at IS NULL`;
  await db`INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
           VALUES (${hash(token)}, ${userId}, ${purpose}, now() + make_interval(hours => ${ttlHours}))`;
  return token;
}

export async function consumeToken(db: Db, token: string, purpose: TokenPurpose): Promise<string> {
  const rows = await db<{ userId: string }[]>`
    UPDATE auth_tokens SET used_at = now()
    WHERE token_hash = ${hash(token)} AND purpose = ${purpose} AND used_at IS NULL AND expires_at > now()
    RETURNING user_id`;
  if (!rows.length) throw new ApiError(400, "invalid_token", "This link is invalid or has expired");
  return rows[0].userId;
}
