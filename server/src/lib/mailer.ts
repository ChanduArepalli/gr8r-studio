/**
 * Admin-managed email (Admin console → Platform → Email):
 *   providers  any number of SMTP servers / email webhooks, each with encrypted credentials
 *   routing    per module (auth, security, invitations, notifications, system): provider + fallback
 *   templates  built-in defaults, overridable per template (subject / HTML / text), on/off
 *   log        every send attempt with provider, status and failover
 * With no provider configured, MAIL_WEBHOOK_URL (env) is used, else messages are only logged.
 */
import nodemailer, { type Transporter } from "nodemailer";
import { sql, type Db } from "./db";
import { decrypt } from "./crypto";
import { branding, platform } from "./platform";
import { log } from "./logger";
import { ALL_TEMPLATES, LAYOUT, render, templateDef, type Module } from "./email-templates";

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:8080").replace(/\/$/, "");

export type ProviderRow = {
  id: string; name: string; type: "smtp" | "webhook"; enabled: boolean; isDefault: boolean; updatedAt: Date;
  config: { host?: string; port?: number; security?: "starttls" | "tls" | "none"; user?: string; fromName?: string; fromEmail?: string; replyTo?: string; webhookUrl?: string };
  secrets: { password?: string; token?: string };
  rawToken?: string; // env fallback only
};
export type SendResult = { delivered: boolean; status: "sent" | "failed" | "logged" | "skipped"; provider?: string; providerId?: string; failover?: boolean; error?: string; messageId?: string };
type Rendered = { subject: string; html: string; text: string };

/* ------------------------------------------------------------------ templates */
type TplRow = { key: string; subject: string; html: string; text: string; enabled: boolean };

export async function loadTemplate(db: Db, key: string) {
  const def = templateDef(key);
  if (!def) throw new Error(`Unknown email template ${key}`);
  const [o] = await db<TplRow[]>`SELECT key, subject, html, text, enabled FROM email_templates WHERE key = ${key}`.catch(() => [] as TplRow[]);
  return { def, subject: o?.subject ?? def.subject, html: o?.html ?? def.html, text: o?.text ?? def.text, enabled: o?.enabled ?? true, customized: !!o };
}

async function brandData() {
  const b = await branding();
  return {
    productName: b.productName, companyName: b.companyName, appUrl: appUrl(), supportEmail: b.supportEmail, year: String(new Date().getFullYear()),
    primaryColor: b.primaryColor, copyright: b.copyright, logoUrl: `${appUrl()}/api/branding/asset/logo`,
  };
}

/** Renders a template (optionally with unsaved edits) inside the base layout. */
export async function renderTemplate(db: Db, key: string, data: Record<string, unknown>, override?: Partial<Rendered>): Promise<Rendered> {
  const t = await loadTemplate(db, key);
  const layout = key === LAYOUT.key ? null : await loadTemplate(db, LAYOUT.key);
  const vars = { ...(await brandData()), ...data };
  const subject = render(override?.subject ?? t.subject, vars, "text").replace(/\s+/g, " ").trim();
  const bodyHtml = render(override?.html ?? t.html, vars, "html");
  const bodyText = render(override?.text ?? t.text, vars, "text");
  if (!layout) return { subject, html: bodyHtml, text: bodyText };
  return {
    subject,
    html: render(layout.html, { ...vars, subject, content: bodyHtml }, "html"),
    text: render(layout.text, { ...vars, subject, content: bodyText }, "text").trim(),
  };
}

/* ------------------------------------------------------------------ providers */
const transports = new Map<string, { stamp: number; t: Transporter }>();

function transportFor(p: ProviderRow) {
  const stamp = new Date(p.updatedAt).getTime();
  const hit = transports.get(p.id);
  if (hit?.stamp === stamp) return hit.t;
  hit?.t.close();
  const c = p.config;
  const t = nodemailer.createTransport({
    host: c.host, port: c.port ?? 587, secure: c.security === "tls", requireTLS: c.security === "starttls", ignoreTLS: c.security === "none",
    auth: c.user ? { user: c.user, pass: p.secrets.password ? decrypt(p.secrets.password) : "" } : undefined,
    pool: true, maxConnections: 3, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, tls: { minVersion: "TLSv1.2" },
  });
  transports.set(p.id, { stamp, t });
  return t;
}

/** Sends through one provider; throws on failure. */
export async function deliverVia(p: ProviderRow, to: string, msg: Rendered, productName: string) {
  const c = p.config;
  const fromName = c.fromName || productName;
  if (p.type === "smtp") {
    if (!c.host || !c.fromEmail) throw new Error("SMTP host and From address must be set");
    const info = await transportFor(p).sendMail({ from: { name: fromName, address: c.fromEmail }, replyTo: c.replyTo || undefined, to, subject: msg.subject, text: msg.text, html: msg.html });
    return info.messageId as string;
  }
  if (!c.webhookUrl) throw new Error("Webhook URL is not set");
  const token = p.rawToken ?? (p.secrets.token ? decrypt(p.secrets.token) : "");
  const res = await fetch(c.webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ to, from: { name: fromName, email: c.fromEmail || null }, subject: msg.subject, text: msg.text, html: msg.html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Webhook responded ${res.status}`);
  return undefined;
}

export async function providers(db: Db) {
  return db<ProviderRow[]>`SELECT id, name, type, config, secrets, enabled, is_default, updated_at FROM email_providers ORDER BY is_default DESC, created_at`;
}

/** Ordered candidates for a module: route provider (or default), then route fallback. */
async function candidates(db: Db, module: Module): Promise<ProviderRow[]> {
  const all = (await providers(db).catch(() => [] as ProviderRow[])).filter((p) => p.enabled);
  const [r] = await db<{ providerId: string | null; fallbackId: string | null }[]>`SELECT provider_id, fallback_id FROM email_routes WHERE module = ${module}`.catch(() => []);
  const primary = all.find((p) => p.id === r?.providerId) ?? all.find((p) => p.isDefault) ?? all[0];
  const fallback = all.find((p) => p.id === r?.fallbackId);
  return [primary, fallback].filter((p, i, a): p is ProviderRow => !!p && a.findIndex((x) => x?.id === p.id) === i);
}

async function writeLog(db: Db, row: { template?: string; module: string; providerId?: string; provider?: string; to: string; subject: string; status: SendResult["status"]; failover?: boolean; error?: string; messageId?: string; workspaceId?: string | null }) {
  await db`INSERT INTO email_log (template, module, provider_id, provider, recipient, subject, status, failover, error, message_id, workspace_id)
           VALUES (${row.template ?? null}, ${row.module}, ${row.providerId ?? null}, ${row.provider ?? null}, ${row.to}, ${row.subject.slice(0, 300)},
                   ${row.status}, ${row.failover ?? false}, ${row.error?.slice(0, 500) ?? null}, ${row.messageId ?? null}, ${row.workspaceId ?? null})`.catch(() => {});
}

/**
 * Renders `key` and sends it to `to` through the module's providers (primary, then fallback).
 * Never throws: returns the outcome, and every attempt is written to the email log.
 */
export async function sendTemplate(key: string, to: string, data: Record<string, unknown>, opts: { db?: Db; workspaceId?: string | null; providerId?: string } = {}): Promise<SendResult> {
  const db = opts.db ?? sql();
  try {
    await platform(db); // warm the settings cache with this connection (the worker passes its own)
    const t = await loadTemplate(db, key);
    const module = t.def.module;
    const msg = await renderTemplate(db, key, data);
    if (!t.enabled) {
      await writeLog(db, { template: key, module, to, subject: msg.subject, status: "skipped", error: "template disabled", workspaceId: opts.workspaceId });
      return { delivered: false, status: "skipped" };
    }
    const brand = await branding();
    let list = await candidates(db, module);
    if (opts.providerId) list = (await providers(db)).filter((p) => p.id === opts.providerId);
    if (!list.length && process.env.MAIL_WEBHOOK_URL)
      list = [{ id: "env", name: "MAIL_WEBHOOK_URL (env)", type: "webhook", enabled: true, isDefault: true, updatedAt: new Date(0), config: { webhookUrl: process.env.MAIL_WEBHOOK_URL }, secrets: {}, rawToken: process.env.MAIL_WEBHOOK_TOKEN }];
    if (!list.length) {
      log.info({ to, subject: msg.subject, template: key }, "[mail] no email provider configured — logged only");
      await writeLog(db, { template: key, module, to, subject: msg.subject, status: "logged", workspaceId: opts.workspaceId });
      return { delivered: false, status: "logged" };
    }
    const errors: string[] = [];
    for (const [i, p] of list.entries()) {
      try {
        const messageId = await deliverVia(p, to, msg, brand.productName);
        await writeLog(db, { template: key, module, providerId: p.id, provider: p.name, to, subject: msg.subject, status: "sent", failover: i > 0, messageId, error: errors.join("; ") || undefined, workspaceId: opts.workspaceId });
        return { delivered: true, status: "sent", provider: p.name, providerId: p.id, failover: i > 0, messageId };
      } catch (e) {
        errors.push(`${p.name}: ${(e as Error).message}`);
        log.warn({ provider: p.name, template: key, err: (e as Error).message }, "mail provider failed");
      }
    }
    await writeLog(db, { template: key, module, providerId: list[0].id, provider: list.map((p) => p.name).join(" → "), to, subject: msg.subject, status: "failed", error: errors.join("; "), workspaceId: opts.workspaceId });
    return { delivered: false, status: "failed", error: errors.join("; ") };
  } catch (e) {
    log.error({ template: key, err: (e as Error).message }, "sendTemplate failed");
    return { delivered: false, status: "failed", error: (e as Error).message };
  }
}

export const TEMPLATE_KEYS = ALL_TEMPLATES.map((t) => t.key);
