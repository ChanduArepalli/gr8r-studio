import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { SsoIn, domainsTaken, encSecret, ssoOut } from "@/lib/sso-admin";
import { auditCtx } from "@/lib/audit";
import { conflict } from "@/lib/errors";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req, "admin");
  const rows = await sql()`SELECT * FROM sso_connections WHERE workspace_id = ${ctx.workspaceId} ORDER BY created_at`;
  return json({ connections: rows.map(ssoOut) });
});

export const POST = route(async (req: NextRequest) => {
  const v = await body(req, SsoIn);
  return json(await withCtx(req, async (t, ctx) => {
    const taken = await domainsTaken(t, v.domains, null);
    if (taken.length) throw conflict(`Already routed to another SSO connection: ${taken.join(", ")}`);
    const [r] = await t`
      INSERT INTO sso_connections (workspace_id, type, name, domains, enabled, enforce, jit, default_role, oidc_issuer, oidc_client_id,
        oidc_client_secret_enc, oidc_scopes, saml_entry_point, saml_idp_issuer, saml_idp_cert, created_by)
      VALUES (${ctx.workspaceId}, ${v.type}, ${v.name}, ${v.domains}, ${v.enabled}, ${v.enforce}, ${v.jit}, ${v.defaultRole},
        ${v.oidcIssuer ?? null}, ${v.oidcClientId ?? null}, ${encSecret(v.oidcClientSecret)}, ${v.oidcScopes ?? "openid email profile"},
        ${v.samlEntryPoint ?? null}, ${v.samlIdpIssuer ?? null}, ${v.samlIdpCert ?? null}, ${ctx.user.id})
      RETURNING *`;
    await auditCtx(t, ctx, "sso.created", { type: "sso_connection", id: r.id }, { type: v.type, domains: v.domains, enforce: v.enforce });
    return ssoOut(r);
  }, "admin"), 201);
});
