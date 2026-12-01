import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql, tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { audit } from "@/lib/audit";
import { badRequest } from "@/lib/errors";
import { MODULES, type Module } from "@/lib/email-templates";

type RouteRow = { module: Module; providerId: string | null; fallbackId: string | null };
const list = async () => {
  const rows = await sql()<RouteRow[]>`SELECT module, provider_id, fallback_id FROM email_routes`;
  return (Object.keys(MODULES) as Module[]).map((m) => ({ module: m, ...MODULES[m], providerId: rows.find((r) => r.module === m)?.providerId ?? null, fallbackId: rows.find((r) => r.module === m)?.fallbackId ?? null }));
};

/** Which provider (and fallback) each module sends through; null provider = the default provider. */
export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  return json(await list());
});

const id = z.string().max(40).nullable();
export const PUT = route(async (req: NextRequest) => {
  const a = await requireSuperAdmin(req);
  const v = await body(req, z.array(z.object({ module: z.enum(Object.keys(MODULES) as [Module, ...Module[]]), providerId: id, fallbackId: id })).max(20));
  await tx(async (t) => {
    const ids = new Set((await t<{ id: string }[]>`SELECT id FROM email_providers`).map((r) => r.id));
    for (const r of v) {
      for (const x of [r.providerId, r.fallbackId]) if (x && !ids.has(x)) throw badRequest(`Unknown provider ${x}`);
      const fb = r.fallbackId && r.fallbackId === r.providerId ? null : r.fallbackId;
      await t`INSERT INTO email_routes (module, provider_id, fallback_id, updated_at) VALUES (${r.module}, ${r.providerId}, ${fb}, now())
              ON CONFLICT (module) DO UPDATE SET provider_id = excluded.provider_id, fallback_id = excluded.fallback_id, updated_at = now()`;
    }
    await audit(t, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.email_routes_updated", targetType: "platform", targetId: "email", metadata: { routes: v } });
  });
  return json(await list());
});
