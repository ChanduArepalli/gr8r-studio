import type { NextRequest } from "next/server";
import { sql, tx } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { audit } from "@/lib/audit";
import { badRequest } from "@/lib/errors";
import { clearOtherDefaults, mergeSecrets, ProviderConfig, ProviderInput, publicProvider, validateProvider } from "@/lib/email-admin";
import type { ProviderRow } from "@/lib/mailer";

/** Email providers (SMTP servers / email webhooks). */
export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const rows = await sql()<ProviderRow[]>`SELECT * FROM email_providers ORDER BY is_default DESC, created_at`;
  return json(rows.map(publicProvider));
});

export const POST = route(async (req: NextRequest) => {
  const a = await requireSuperAdmin(req);
  const v = await body(req, ProviderInput);
  const config = ProviderConfig.parse(v.config);
  const err = validateProvider(v.type, config);
  if (err) throw badRequest(err);
  const row = await tx(async (t) => {
    const [{ n }] = await t<{ n: number }[]>`SELECT count(*)::int AS n FROM email_providers`;
    const isDefault = v.isDefault || n === 0; // the first provider becomes the default
    const [r] = await t<ProviderRow[]>`
      INSERT INTO email_providers (name, type, config, secrets, enabled, is_default, created_by)
      VALUES (${v.name}, ${v.type}, ${t.json(config as never)}, ${t.json(mergeSecrets({}, v.secrets) as never)}, ${v.enabled}, false, ${a.user.id})
      RETURNING *`;
    if (isDefault) {
      await clearOtherDefaults(t, r.id);
      await t`UPDATE email_providers SET is_default = true WHERE id = ${r.id}`;
      r.isDefault = true;
    }
    await audit(t, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: "platform.email_provider_created", targetType: "email_provider", targetId: r.id, metadata: { name: v.name, type: v.type } });
    return r;
  });
  return json(publicProvider(row), 201);
});
