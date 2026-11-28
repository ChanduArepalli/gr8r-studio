import { z } from "zod";
import type { Db } from "./db";
import { encrypt } from "./crypto";
import { oidcCallbackUrl, samlUrls } from "./sso";

const domain = z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Not a domain");
export const SsoIn = z.object({
  type: z.enum(["oidc", "saml"]),
  name: z.string().trim().min(1).max(80),
  domains: z.array(domain).min(1, "Add at least one email domain").max(50),
  enabled: z.boolean().default(true),
  enforce: z.boolean().default(false),
  jit: z.boolean().default(true),
  defaultRole: z.enum(["admin", "member", "guest"]).default("member"),
  oidcIssuer: z.string().url().optional(),
  oidcClientId: z.string().max(300).optional(),
  oidcClientSecret: z.string().max(500).optional(),     // write-only
  oidcScopes: z.string().max(300).optional(),
  samlEntryPoint: z.string().url().optional(),
  samlIdpIssuer: z.string().max(500).optional(),
  samlIdpCert: z.string().max(20_000).optional(),
});

export function ssoOut(r: Record<string, unknown>) {
  const { oidcClientSecretEnc, ...rest } = r;
  return {
    ...rest,
    hasClientSecret: !!oidcClientSecretEnc,
    serviceProvider: r.type === "oidc" ? { redirectUri: oidcCallbackUrl() } : samlUrls(String(r.id)),
    loginUrl: `/api/auth/sso/start?connection=${r.id}`,
  };
}

export async function domainsTaken(db: Db, domains: string[], exceptId: string | null) {
  const rows = await db<{ d: string }[]>`
    SELECT DISTINCT unnest(domains)::text AS d FROM sso_connections WHERE id IS DISTINCT FROM ${exceptId}
    INTERSECT SELECT unnest(${domains}::text[])`;
  return rows.map((r) => r.d);
}

export const encSecret = (s?: string) => (s ? encrypt(s) : null);
