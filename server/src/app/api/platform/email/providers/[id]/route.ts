import type { NextRequest } from "next/server";
import { tx } from "@/lib/db";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";
import { clearOtherDefaults, mergeSecrets, ProviderConfig, ProviderPatch, publicProvider, validateProvider } from "@/lib/email-admin";
import type { ProviderRow } from "@/lib/mailer";

type P = RouteCtx<{ id: string }>;

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const { id } = await params;
  const v = await body(req, ProviderPatch);
  const row = await tx(async (t) => {
    const [cur] = await t<ProviderRow[]>`SELECT * FROM email_providers WHERE id = ${id} FOR UPDATE`;
    if (!cur) throw notFound("Email provider");
    const type = v.type ?? cur.type;
    const config = ProviderConfig.parse({ ...cur.config, ...(v.config ?? {}) });
    const err = validateProvider(type, config);
    if (err) throw badRequest(err);
    if (v.isDefault === false && cur.isDefault) throw badRequest("Make another provider the default instead");
    if (v.isDefault) await clearOtherDefaults(t, id);
    const [r] = await t<ProviderRow[]>`
      UPDATE email_providers SET name = ${v.name ?? cur.name}, type = ${type}, config = ${t.json(config as never)},
        secrets = ${t.json(mergeSecrets(cur.secrets, v.secrets ?? {}) as never)}, enabled = ${v.enabled ?? cur.enabled},
        is_default = ${v.isDefault ?? cur.isDefault}
      WHERE id = ${id} RETURNING *`;
    await audit(t, {
      workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.email_provider_updated", targetType: "email_provider", targetId: id,
      metadata: { fields: Object.keys(v).filter((k) => k !== "secrets"), secretsChanged: Object.keys(v.secrets ?? {}) },
    });
    return r;
  });
  return json(publicProvider(row));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const a = await requireSuperAdmin(req);
  const { id } = await params;
  await tx(async (t) => {
    const [cur] = await t<ProviderRow[]>`DELETE FROM email_providers WHERE id = ${id} RETURNING *`;
    if (!cur) throw notFound("Email provider");
    if (cur.isDefault) // promote the oldest remaining provider
      await t`UPDATE email_providers SET is_default = true WHERE id = (SELECT id FROM email_providers ORDER BY created_at LIMIT 1)`;
    await audit(t, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.email_provider_deleted", targetType: "email_provider", targetId: id, metadata: { name: cur.name } });
  });
  return noContent();
});
