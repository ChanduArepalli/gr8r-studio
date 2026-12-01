import { sql } from "./db";
import { sendTemplate } from "./mailer";
import { reqCtx } from "./logger";

/** Fire-and-forget security alert to the account owner (password / 2FA changes). */
export async function securityAlert(key: "security.password_changed" | "security.two_factor_changed", userId: string, extra: Record<string, string> = {}) {
  const ip = reqCtx()?.ip ?? "";
  try {
    const [u] = await sql()<{ email: string; name: string }[]>`SELECT email, name FROM users WHERE id = ${userId} AND deleted_at IS NULL`;
    if (!u) return;
    const time = new Date().toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC";
    await sendTemplate(key, u.email, { name: u.name, time, ip, ...extra });
  } catch {
    /* alerts are best-effort */
  }
}
