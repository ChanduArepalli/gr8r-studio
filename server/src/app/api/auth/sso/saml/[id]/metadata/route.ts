import type { NextRequest } from "next/server";
import { route, type RouteCtx } from "@/lib/http";
import { getConnection, samlFor } from "@/lib/sso";
import { notFound } from "@/lib/errors";

/** SP metadata to upload into the IdP (Okta, Entra ID, ADFS, OneLogin, JumpCloud, ...). */
export const GET = route(async (_req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const c = await getConnection(id);
  if (!c || c.type !== "saml") throw notFound("SAML connection");
  const xml = samlFor(c).generateServiceProviderMetadata(null, null);
  return new Response(xml, { headers: { "content-type": "application/samlmetadata+xml; charset=utf-8" } });
});
