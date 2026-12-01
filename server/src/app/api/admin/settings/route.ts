import type { NextRequest } from "next/server";
import { patchOf } from "@/lib/schemas";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { Policies, RetentionPolicy, SecurityPolicy, getPolicies } from "@/lib/policy";
import { auditCtx } from "@/lib/audit";
import { ApiError, forbidden } from "@/lib/errors";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req, "admin");
  return json(await getPolicies(sql(), ctx.workspaceId));
});

/** Security (owner/admin) and retention (owner) policies. */
export const PATCH = route(async (req: NextRequest) => {
  const v = await body(req, z.object({ security: patchOf(SecurityPolicy).optional(), retention: patchOf(RetentionPolicy).optional() }));
  return json(await withCtx(req, async (t, ctx) => {
    const cur = await getPolicies(t, ctx.workspaceId);
    if (v.retention && ctx.role !== "owner") throw forbidden("Only the owner can change data retention");
    const next = Policies.parse({ security: { ...cur.security, ...v.security }, retention: { ...cur.retention, ...v.retention } });
    if (next.security.require2fa && !cur.security.require2fa) {
      const [me] = await t`SELECT totp_enabled_at FROM users WHERE id = ${ctx.user.id}`;
      if (!me.totpEnabledAt) throw new ApiError(400, "enable_2fa_first", "Turn on two-factor authentication for your own account before requiring it");
    }
    await t`UPDATE workspaces SET settings = settings || ${t.json(next as never)} WHERE id = ${ctx.workspaceId}`;
    await auditCtx(t, ctx, "workspace.policy_changed", { type: "workspace", id: ctx.workspaceId }, { before: cur, after: next });
    return next;
  }, "admin"));
});
