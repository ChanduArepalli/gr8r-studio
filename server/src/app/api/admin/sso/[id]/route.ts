import type { NextRequest } from "next/server";
import { patchOf } from "@/lib/schemas";
import { sql } from "@/lib/db";
import { body, json, noContent, route, type RouteCtx } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { SsoIn, domainsTaken, encSecret, ssoOut } from "@/lib/sso-admin";
import { auditCtx } from "@/lib/audit";
import { conflict, notFound } from "@/lib/errors";

type P = RouteCtx<{ id: string }>;

export const GET = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const ctx = await requireWorkspace(req, "admin");
  const [r] = await sql()`SELECT * FROM sso_connections WHERE id = ${id} AND workspace_id = ${ctx.workspaceId}`;
  if (!r) throw notFound("SSO connection");
  return json(ssoOut(r));
});

export const PATCH = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  const v = await body(req, patchOf(SsoIn));
  return json(await withCtx(req, async (t, ctx) => {
    const [cur] = await t`SELECT * FROM sso_connections WHERE id = ${id} AND workspace_id = ${ctx.workspaceId}`;
    if (!cur) throw notFound("SSO connection");
    if (v.domains) {
      const taken = await domainsTaken(t, v.domains, id);
      if (taken.length) throw conflict(`Already routed to another SSO connection: ${taken.join(", ")}`);
    }
    const [r] = await t`
      UPDATE sso_connections SET
        name = coalesce(${v.name ?? null}, name), domains = coalesce(${v.domains ?? null}::citext[], domains),
        enabled = coalesce(${v.enabled ?? null}, enabled), enforce = coalesce(${v.enforce ?? null}, enforce), jit = coalesce(${v.jit ?? null}, jit),
        default_role = coalesce(${v.defaultRole ?? null}::workspace_role, default_role),
        oidc_issuer = coalesce(${v.oidcIssuer ?? null}, oidc_issuer), oidc_client_id = coalesce(${v.oidcClientId ?? null}, oidc_client_id),
        oidc_client_secret_enc = coalesce(${encSecret(v.oidcClientSecret)}, oidc_client_secret_enc),
        oidc_scopes = coalesce(${v.oidcScopes ?? null}, oidc_scopes), saml_entry_point = coalesce(${v.samlEntryPoint ?? null}, saml_entry_point),
        saml_idp_issuer = coalesce(${v.samlIdpIssuer ?? null}, saml_idp_issuer), saml_idp_cert = coalesce(${v.samlIdpCert ?? null}, saml_idp_cert)
      WHERE id = ${id} RETURNING *`;
    const changed = Object.keys(v).filter((k) => k !== "oidcClientSecret");
    await auditCtx(t, ctx, "sso.updated", { type: "sso_connection", id }, { fields: changed, secretRotated: !!v.oidcClientSecret });
    return ssoOut(r);
  }, "admin"));
});

export const DELETE = route(async (req: NextRequest, { params }: P) => {
  const { id } = await params;
  await withCtx(req, async (t, ctx) => {
    const r = await t`DELETE FROM sso_connections WHERE id = ${id} AND workspace_id = ${ctx.workspaceId} RETURNING id`;
    if (!r.length) throw notFound("SSO connection");
    await auditCtx(t, ctx, "sso.deleted", { type: "sso_connection", id });
  }, "admin");
  return noContent();
});
