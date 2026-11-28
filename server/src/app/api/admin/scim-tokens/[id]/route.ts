import type { NextRequest } from "next/server";
import { noContent, route, type RouteCtx } from "@/lib/http";
import { withCtx } from "@/lib/handlers";
import { auditCtx } from "@/lib/audit";
import { notFound } from "@/lib/errors";

export const DELETE = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const { id } = await params;
  await withCtx(req, async (t, ctx) => {
    const r = await t`UPDATE scim_tokens SET revoked_at = now() WHERE id = ${id} AND workspace_id = ${ctx.workspaceId} AND revoked_at IS NULL RETURNING id`;
    if (!r.length) throw notFound("Token");
    await auditCtx(t, ctx, "scim.token_revoked", { type: "scim_token", id });
  }, "admin");
  return noContent();
});
