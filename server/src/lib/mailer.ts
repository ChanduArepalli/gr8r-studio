/**
 * Outbound email hook. No mail provider is bundled: by default messages are written to the
 * server log so links can be copied during development. Set MAIL_WEBHOOK_URL to POST each
 * message as JSON to your own mail service (Resend, SES, Postmark relay, n8n, ...).
 */
export async function sendMail(msg: { to: string; subject: string; text: string; link?: string }) {
  const hook = process.env.MAIL_WEBHOOK_URL;
  if (!hook) {
    console.info(`[mail] to=${msg.to} subject="${msg.subject}"${msg.link ? ` link=${msg.link}` : ""}`);
    return;
  }
  try {
    const res = await fetch(hook, {
      method: "POST",
      headers: { "content-type": "application/json", ...(process.env.MAIL_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.MAIL_WEBHOOK_TOKEN}` } : {}) },
      body: JSON.stringify(msg),
    });
    if (!res.ok) console.error(`[mail] webhook responded ${res.status}`);
  } catch (e) {
    console.error("[mail] webhook failed", e);
  }
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:8080").replace(/\/$/, "");
