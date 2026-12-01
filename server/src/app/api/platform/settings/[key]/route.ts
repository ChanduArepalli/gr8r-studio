import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { isConnectionSecret, publicView, requireSuperAdmin, saveSettings, settingsChanged, SCHEMAS, SECRET_KEYS, type Key } from "@/lib/platform";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";

type P = RouteCtx<{ key: string }>;
const isKey = (k: string): k is Key => k in SCHEMAS;

export const GET = route(async (req: NextRequest, { params }: P) => {
  await requireSuperAdmin(req);
  const { key } = await params;
  if (!isKey(key)) throw notFound("Settings group");
  return json(await publicView(key));
});

/**
 * { values: {...partial settings}, secrets: { name: "new value" | null } }
 * Secrets are write-only: send a string to set, null or "" to clear, omit to keep.
 */
export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const { key } = await params;
  if (!isKey(key)) throw notFound("Settings group");
  const v = await body(req, z.object({ values: z.record(z.string(), z.unknown()).default({}), secrets: z.record(z.string(), z.string().max(4000).nullable()).default({}) }));
  for (const s of Object.keys(v.secrets)) {
    const ok = SECRET_KEYS[key].includes(s) || (key === "integrations" && isConnectionSecret(s));
    if (!ok) throw badRequest(`Unknown secret "${s}" for ${key}`);
  }
  if ("version" in v.values) delete v.values.version;
  for (const k of Object.keys(v.values)) if (k.startsWith("has")) delete v.values[k];
  const saved = await tx(async (t) => {
    const r = await saveSettings(t, key, v.values, v.secrets, a.user.id);
    await audit(t, {
      workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: `platform.${key}_updated`, targetType: "platform", targetId: key,
      metadata: { fields: Object.keys(v.values), secretsChanged: Object.keys(v.secrets) },
    });
    return r;
  });
  await settingsChanged();
  void saved;
  return json(await publicView(key));
});
