import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { ALL_TEMPLATES, MODULES } from "@/lib/email-templates";

export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const rows = await sql()<{ key: string; enabled: boolean; version: number; updatedAt: Date }[]>`SELECT key, enabled, version, updated_at FROM email_templates`;
  return json({
    modules: MODULES,
    templates: ALL_TEMPLATES.map((d) => {
      const o = rows.find((r) => r.key === d.key);
      return { key: d.key, module: d.module, name: d.name, description: d.description, customized: !!o, enabled: o?.enabled ?? true, version: o?.version ?? 0, updatedAt: o?.updatedAt ?? null };
    }),
  });
});
