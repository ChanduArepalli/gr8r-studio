import { z } from "zod";
import type { Db } from "./db";
import { encrypt } from "./crypto";
import type { ProviderRow } from "./mailer";

const email = z.union([z.string().trim().email(), z.literal("")]);
export const ProviderConfig = z.object({
  host: z.string().trim().max(255).default(""),
  port: z.number().int().min(1).max(65535).default(587),
  security: z.enum(["starttls", "tls", "none"]).default("starttls"),
  user: z.string().max(255).default(""),
  fromName: z.string().max(80).default(""),
  fromEmail: email.default(""),
  replyTo: email.default(""),
  webhookUrl: z.union([z.string().url(), z.literal("")]).default(""),
});
export const ProviderInput = z.object({
  name: z.string().trim().min(1).max(80),
  type: z.enum(["smtp", "webhook"]),
  enabled: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  config: ProviderConfig.partial().default({}),
  // write-only: string sets, null/"" clears, omitted keeps
  secrets: z.object({ password: z.string().max(4000).nullable().optional(), token: z.string().max(4000).nullable().optional() }).default({}),
});

/** PATCH body: no defaults, so omitted fields stay unchanged. */
export const ProviderPatch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  type: z.enum(["smtp", "webhook"]).optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  secrets: z.object({ password: z.string().max(4000).nullable().optional(), token: z.string().max(4000).nullable().optional() }).optional(),
});

/** Public shape: never returns secrets, only has* flags. */
export function publicProvider(p: ProviderRow & { lastTestAt?: Date | null; lastTestOk?: boolean | null; lastError?: string | null; createdAt?: Date }) {
  return {
    id: p.id, name: p.name, type: p.type, enabled: p.enabled, isDefault: p.isDefault, config: ProviderConfig.parse(p.config ?? {}),
    hasPassword: !!p.secrets?.password, hasToken: !!p.secrets?.token,
    lastTestAt: p.lastTestAt ?? null, lastTestOk: p.lastTestOk ?? null, lastError: p.lastError ?? null, updatedAt: p.updatedAt,
  };
}

export function mergeSecrets(cur: Record<string, string>, patch: Record<string, string | null | undefined>) {
  const out = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null || v === "") delete out[k];
    else out[k] = encrypt(v);
  }
  return out;
}

export function validateProvider(type: "smtp" | "webhook", cfg: z.infer<typeof ProviderConfig>) {
  if (type === "smtp" && (!cfg.host || !cfg.fromEmail)) return "SMTP providers need a host and a From address";
  if (type === "webhook" && !cfg.webhookUrl) return "Webhook providers need a URL";
  return null;
}

export async function clearOtherDefaults(db: Db, keep: string) {
  await db`UPDATE email_providers SET is_default = false WHERE is_default AND id <> ${keep}`;
}

export const PROVIDER_COLS = "id, name, type, config, secrets, enabled, is_default, last_test_at, last_test_ok, last_error, created_at, updated_at";
