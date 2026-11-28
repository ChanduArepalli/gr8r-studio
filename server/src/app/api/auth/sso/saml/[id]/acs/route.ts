import type { NextRequest } from "next/server";
import { route, type RouteCtx } from "@/lib/http";
import { claimAssertion, getConnection, readRelay, samlFor, samlProfileToUser } from "@/lib/sso";
import { finishSso, ssoFailure } from "@/lib/sso-http";
import { ApiError } from "@/lib/errors";

/** Assertion Consumer Service: the IdP POSTs the signed SAMLResponse here. */
export const POST = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  const c = await getConnection(id);
  try {
    if (!c || c.type !== "saml" || !c.enabled) throw new ApiError(404, "sso_disabled", "This SSO connection is not available");
    const form = await req.formData();
    const SAMLResponse = String(form.get("SAMLResponse") ?? "");
    if (!SAMLResponse) throw new ApiError(400, "saml_missing", "Missing SAMLResponse");
    const { profile } = await samlFor(c).validatePostResponseAsync({ SAMLResponse });
    if (!profile) throw new ApiError(400, "saml_invalid", "Empty SAML profile");
    const assertionId = String((profile as Record<string, unknown>).ID ?? (profile as Record<string, unknown>).sessionIndex ?? "");
    if (assertionId) await claimAssertion(`${c.id}:${assertionId}`);
    const { returnTo } = await readRelay(form.get("RelayState") ? String(form.get("RelayState")) : null);
    return await finishSso(req, c, samlProfileToUser(profile as Record<string, unknown>), returnTo);
  } catch (e) {
    return ssoFailure(e, c?.workspaceId);
  }
});
