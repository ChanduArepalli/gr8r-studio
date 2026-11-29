/**
 * Platform-wide settings, controlled by super admins from the console (/admin → Platform).
 * Branding, email (SMTP / webhook), storage (local / S3), integrations (Slack, webhooks) and
 * sign-up policy live in Postgres; secrets are encrypted with ENCRYPTION_KEY and never returned.
 *
 * Only bootstrap secrets stay in the environment: DATABASE_URL, JWT_SECRET, ENCRYPTION_KEY, REDIS_URL.
 * Environment values for email/storage are used as fallbacks until a super admin saves settings.
 */
import { z } from "zod";
import type { NextRequest } from "next/server";
import { sql, type Db } from "./db";
import { decrypt, encrypt } from "./crypto";
import { requireAuth } from "./auth";
import { forbidden } from "./errors";
import { redis, redisSub } from "./redis";
import { log } from "./logger";

/* ------------------------------------------------------------------ schemas */
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected #RRGGBB");
const url = z.union([z.string().url(), z.literal("")]);

export const BrandingSchema = z.object({
  companyName: z.string().trim().min(1).max(80).default("Avengers"),
  productName: z.string().trim().min(1).max(80).default("Avengers Portal"),
  tagline: z.string().max(160).default("A calm, structured project management workspace."),
  copyright: z.string().max(200).default("© {year} Avengers. All rights reserved."),
  primaryColor: hex.default("#4F46E5"),
  supportEmail: z.union([z.string().email(), z.literal("")]).default(""),
  websiteUrl: url.default(""),
  termsUrl: url.default(""),
  privacyUrl: url.default(""),
});

export const EmailSchema = z.object({
  provider: z.enum(["smtp", "webhook", "log"]).default("log"),
  fromName: z.string().max(80).default(""),           // empty → productName
  fromEmail: z.union([z.string().email(), z.literal("")]).default(""),
  replyTo: z.union([z.string().email(), z.literal("")]).default(""),
  smtpHost: z.string().max(255).default(""),
  smtpPort: z.number().int().min(1).max(65535).default(587),
  smtpSecurity: z.enum(["starttls", "tls", "none"]).default("starttls"),
  smtpUser: z.string().max(255).default(""),
  webhookUrl: url.default(""),
});
export const EMAIL_SECRETS = ["smtpPassword", "webhookToken"] as const;

export const StorageSchema = z.object({
  driver: z.enum(["env", "local", "s3"]).default("env"),   // env = use STORAGE_DRIVER / S3_* variables
  s3Bucket: z.string().max(255).default(""),
  s3Region: z.string().max(64).default("us-east-1"),
  s3Endpoint: url.default(""),
  s3ForcePathStyle: z.boolean().default(false),
  s3AccessKeyId: z.string().max(255).default(""),
  s3Prefix: z.string().max(200).default(""),
  s3Sse: z.enum(["", "AES256", "aws:kms"]).default(""),
});
export const STORAGE_SECRETS = ["s3SecretAccessKey"] as const;

const Webhook = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  name: z.string().trim().min(1).max(80),
  url: z.string().url(),
  enabled: z.boolean().default(true),
  events: z.array(z.string().max(40)).max(20).default(["*"]),
});
export const IntegrationsSchema = z.object({
  slackEnabled: z.boolean().default(false),
  slackEvents: z.array(z.string().max(40)).max(20).default(["task.completed", "project.created", "comment.created"]),
  webhooks: z.array(Webhook).max(20).default([]),
});
export const INTEGRATION_SECRETS = ["slackWebhookUrl"] as const; // + webhook:<id> signing secrets

export const GeneralSchema = z.object({
  signupMode: z.enum(["env", "open", "invite"]).default("env"),
  allowedSignupDomains: z.array(z.string().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).max(50).default([]),
  maintenanceBanner: z.string().max(300).default(""),
});

export const SCHEMAS = { branding: BrandingSchema, email: EmailSchema, storage: StorageSchema, integrations: IntegrationsSchema, general: GeneralSchema } as const;
export type Key = keyof typeof SCHEMAS;
export type Settings = { [K in Key]: z.infer<(typeof SCHEMAS)[K]> };
export const SECRET_KEYS: Record<Key, readonly string[]> = {
  branding: [], email: EMAIL_SECRETS, storage: STORAGE_SECRETS, integrations: INTEGRATION_SECRETS, general: [],
};

/* ------------------------------------------------------------------ cache */
type Row = { key: Key; value: Record<string, unknown>; secrets: Record<string, string>; version: number };
type Snapshot = { settings: Settings; secrets: Record<Key, Record<string, string>>; versions: Record<string, number>; at: number };

const CHANNEL = "gr8r:platform-settings";
const TTL = 15_000;
const g = globalThis as unknown as { __gr8rPlatform?: Snapshot; __gr8rPlatformSub?: boolean };

function listenForChanges() {
  if (g.__gr8rPlatformSub) return;
  g.__gr8rPlatformSub = true;
  const sub = redisSub();
  if (!sub) return;
  sub.subscribe(CHANNEL).catch(() => {});
  sub.on("message", (c) => {
    if (c === CHANNEL) g.__gr8rPlatform = undefined; // next read reloads
  });
}

export async function platform(dbArg?: Db, fresh = false): Promise<Snapshot> {
  listenForChanges();
  const hit = g.__gr8rPlatform;
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit;
  let rows: Row[] = [];
  try {
    const db = dbArg ?? sql(); // resolved only on a cache miss (the worker passes its own connection)
    rows = await db<Row[]>`SELECT key, value, secrets, version FROM platform_settings`;
  } catch (e) {
    // table missing (migrations pending): defaults only
    log.warn({ err: (e as Error).message }, "platform settings unavailable; using defaults");
  }
  const by = new Map(rows.map((r) => [r.key, r]));
  const settings = {} as Settings;
  const secrets = {} as Snapshot["secrets"];
  const versions: Record<string, number> = {};
  for (const k of Object.keys(SCHEMAS) as Key[]) {
    const r = by.get(k);
    (settings as Record<Key, unknown>)[k] = SCHEMAS[k].parse(r?.value ?? {});
    secrets[k] = r?.secrets ?? {};
    versions[k] = r?.version ?? 0;
  }
  const snap = { settings, secrets, versions, at: Date.now() };
  g.__gr8rPlatform = snap;
  return snap;
}

/** Decrypted secret value ("" when unset). */
export async function secret(key: Key, name: string): Promise<string> {
  const enc = (await platform()).secrets[key]?.[name];
  if (!enc) return "";
  try {
    return decrypt(enc);
  } catch {
    log.error({ key, name }, "cannot decrypt platform secret — was ENCRYPTION_KEY changed?");
    return "";
  }
}

/**
 * Saves one settings group. `patch` merges into the current value; `secretPatch` sets (string),
 * keeps (undefined) or clears (null or "") individual secrets.
 */
export async function saveSettings(db: Db, key: Key, patch: Record<string, unknown>, secretPatch: Record<string, string | null | undefined>, userId: string) {
  const [cur] = await db<Row[]>`SELECT key, value, secrets, version FROM platform_settings WHERE key = ${key} FOR UPDATE`;
  const value = SCHEMAS[key].parse({ ...(cur?.value ?? {}), ...patch });
  const secrets: Record<string, string> = { ...(cur?.secrets ?? {}) };
  for (const [name, v] of Object.entries(secretPatch)) {
    if (v === undefined) continue;
    if (v === null || v === "") delete secrets[name];
    else secrets[name] = encrypt(v);
  }
  await db`
    INSERT INTO platform_settings (key, value, secrets, version, updated_by, updated_at)
    VALUES (${key}, ${db.json(value as never)}, ${db.json(secrets as never)}, 1, ${userId}, now())
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, secrets = excluded.secrets,
      version = platform_settings.version + 1, updated_by = excluded.updated_by, updated_at = now()`;
  return { value, secretNames: Object.keys(secrets) };
}

/** Drops the cache here and tells every other replica to do the same. */
export async function settingsChanged() {
  g.__gr8rPlatform = undefined;
  await redis()?.publish(CHANNEL, String(Date.now())).catch(() => {});
}

/** Public view of a settings group: values plus `has<Secret>` flags, never the secrets. */
export async function publicView(key: Key) {
  const p = await platform(sql(), true);
  const flags: Record<string, boolean> = {};
  for (const s of SECRET_KEYS[key]) flags[`has${s[0].toUpperCase()}${s.slice(1)}`] = !!p.secrets[key][s];
  if (key === "integrations")
    for (const w of p.settings.integrations.webhooks) flags[`hasSecret:${w.id}`] = !!p.secrets.integrations[`webhook:${w.id}`];
  return { ...p.settings[key], ...flags, version: p.versions[key] };
}

/* ------------------------------------------------------------------ branding helpers */
export async function branding() {
  const b = (await platform()).settings.branding;
  return { ...b, copyright: b.copyright.replace(/\{year\}/g, String(new Date().getFullYear())) };
}

/* ------------------------------------------------------------------ super admin */
export async function requireSuperAdmin(req: NextRequest) {
  const a = await requireAuth(req);
  const [u] = await sql()<{ isSuperAdmin: boolean }[]>`SELECT is_super_admin FROM users WHERE id = ${a.user.id}`;
  if (!u?.isSuperAdmin) throw forbidden("Only platform super admins can do this");
  return a;
}

/**
 * Grants super admin when (a) the email is listed in SUPERADMIN_EMAILS, or (b) nobody is super
 * admin yet — the first account on a fresh installation owns the platform.
 */
export async function maybeBootstrapSuperAdmin(db: Db, userId: string, email: string) {
  const listed = (process.env.SUPERADMIN_EMAILS ?? "").toLowerCase().split(/[,\s]+/).filter(Boolean);
  if (listed.includes(email.toLowerCase())) {
    await db`UPDATE users SET is_super_admin = true WHERE id = ${userId} AND NOT is_super_admin`;
    return true;
  }
  const r = await db`
    UPDATE users SET is_super_admin = true
    WHERE id = ${userId} AND NOT EXISTS (SELECT 1 FROM users WHERE is_super_admin)
    RETURNING id`;
  return r.length > 0;
}

/** Effective sign-up mode: platform setting, else SIGNUP_MODE env. */
export async function signupMode(): Promise<"open" | "invite"> {
  const g2 = (await platform()).settings.general;
  if (g2.signupMode !== "env") return g2.signupMode;
  return process.env.SIGNUP_MODE === "invite" ? "invite" : "open";
}
