/**
 * Outgoing email, configured by super admins (Platform → Email):
 *   smtp     any SMTP server (SES, SendGrid, Postmark, Mailgun, Microsoft 365, Google Workspace, Postfix)
 *   webhook  POST the message as JSON to your own service (n8n, Zapier, a relay)
 *   log      print links to the server log (development)
 * Until a super admin saves email settings, MAIL_WEBHOOK_URL from the environment is honoured.
 * Every message is rendered with the platform branding.
 */
import nodemailer, { type Transporter } from "nodemailer";
import { platform, secret, branding } from "./platform";
import { log } from "./logger";

export type Mail = { to: string; subject: string; text: string; link?: string; linkLabel?: string };
export type MailResult = { delivered: boolean; provider: string; error?: string; messageId?: string };

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:8080").replace(/\/$/, "");

let cached: { key: string; t: Transporter } | null = null;
async function transport() {
  const p = await platform();
  const e = p.settings.email;
  const pass = await secret("email", "smtpPassword");
  const key = JSON.stringify([e.smtpHost, e.smtpPort, e.smtpSecurity, e.smtpUser, pass, p.versions.email]);
  if (cached?.key === key) return cached.t;
  cached?.t.close();
  const t = nodemailer.createTransport({
    host: e.smtpHost,
    port: e.smtpPort,
    secure: e.smtpSecurity === "tls",
    requireTLS: e.smtpSecurity === "starttls",
    ignoreTLS: e.smtpSecurity === "none",
    auth: e.smtpUser ? { user: e.smtpUser, pass } : undefined,
    pool: true,
    maxConnections: 3,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    tls: { minVersion: "TLSv1.2" },
  });
  cached = { key, t };
  return t;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function renderMail(m: Mail) {
  const b = await branding();
  const logo = `${appUrl()}/api/branding/asset/logo`;
  const button = m.link
    ? `<p style="margin:28px 0"><a href="${esc(m.link)}" style="background:${b.primaryColor};color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;display:inline-block">${esc(m.linkLabel ?? "Open")}</a></p>
       <p style="color:#6b6a66;font-size:12px">If the button doesn't work, paste this link into your browser:<br><span style="word-break:break-all">${esc(m.link)}</span></p>`
    : "";
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d1c1a">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
  <table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:12px;padding:32px;border:1px solid #e7e5e4">
    <tr><td><img src="${logo}" alt="${esc(b.productName)}" height="32" style="height:32px;display:block;margin-bottom:24px"></td></tr>
    <tr><td style="font-size:15px;line-height:1.6">
      <h1 style="font-size:20px;margin:0 0 12px">${esc(m.subject)}</h1>
      <p style="margin:0;white-space:pre-line">${esc(m.text)}</p>${button}
    </td></tr>
  </table>
  <p style="color:#8a8780;font-size:12px;margin-top:16px">${esc(b.copyright)}${b.supportEmail ? ` · <a href="mailto:${esc(b.supportEmail)}" style="color:#8a8780">${esc(b.supportEmail)}</a>` : ""}</p>
  </td></tr></table></body></html>`;
  const text = `${m.text}${m.link ? `\n\n${m.linkLabel ?? "Open"}: ${m.link}` : ""}\n\n— ${b.productName}\n${b.copyright}`;
  return { html, text, brand: b };
}

export async function sendMail(m: Mail): Promise<MailResult> {
  const p = await platform();
  const e = p.settings.email;
  const configured = p.versions.email > 0;
  const provider = configured ? e.provider : process.env.MAIL_WEBHOOK_URL ? "webhook" : "log";
  const { html, text, brand } = await renderMail(m);
  const subject = m.subject.includes(brand.productName) ? m.subject : `${m.subject} — ${brand.productName}`;
  const fromName = e.fromName || brand.productName;

  try {
    if (provider === "smtp") {
      if (!e.smtpHost || !e.fromEmail) throw new Error("SMTP host and From address must be set");
      const info = await (await transport()).sendMail({
        from: { name: fromName, address: e.fromEmail },
        replyTo: e.replyTo || brand.supportEmail || undefined,
        to: m.to,
        subject,
        text,
        html,
      });
      log.info({ to: m.to, subject, messageId: info.messageId }, "mail sent");
      return { delivered: true, provider, messageId: info.messageId };
    }
    if (provider === "webhook") {
      const url = configured ? e.webhookUrl : process.env.MAIL_WEBHOOK_URL!;
      const token = configured ? await secret("email", "webhookToken") : process.env.MAIL_WEBHOOK_TOKEN ?? "";
      if (!url) throw new Error("Email webhook URL is not set");
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ to: m.to, from: { name: fromName, email: e.fromEmail || null }, subject, text, html, link: m.link ?? null }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`webhook responded ${res.status}`);
      return { delivered: true, provider };
    }
    log.info({ to: m.to, subject, link: m.link }, "[mail] (log only — configure Platform → Email to deliver)");
    return { delivered: false, provider: "log" };
  } catch (err) {
    const error = (err as Error).message;
    log.error({ to: m.to, subject, provider, err: error }, "mail delivery failed");
    return { delivered: false, provider, error };
  }
}
