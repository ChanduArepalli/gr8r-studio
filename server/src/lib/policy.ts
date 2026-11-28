import { z } from "zod";
import type { Db } from "./db";

export const SecurityPolicy = z.object({
  require2fa: z.boolean().default(false),
  allowedEmailDomains: z.array(z.string().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)).max(50).default([]),
  guestsAllowed: z.boolean().default(true),
});
export const RetentionPolicy = z.object({
  activityDays: z.number().int().min(30).max(3650).nullable().default(null),
  auditDays: z.number().int().min(90).max(3650).nullable().default(null),
  notificationsDays: z.number().int().min(7).max(3650).nullable().default(90),
  archivedPurgeDays: z.number().int().min(7).max(3650).nullable().default(null),
  sessionsDays: z.number().int().min(1).max(365).nullable().default(30),
});
export const Policies = z.object({ security: SecurityPolicy.default(SecurityPolicy.parse({})), retention: RetentionPolicy.default(RetentionPolicy.parse({})) });
export type Policies = z.infer<typeof Policies>;

export async function getPolicies(db: Db, workspaceId: string): Promise<Policies> {
  const [w] = await db<{ settings: Record<string, unknown> }[]>`SELECT settings FROM workspaces WHERE id = ${workspaceId}`;
  return Policies.parse(w?.settings ?? {});
}
