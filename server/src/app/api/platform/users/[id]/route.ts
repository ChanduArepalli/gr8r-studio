import type { NextRequest } from "next/server";
import { z } from "zod";
import { tx } from "@/lib/db";
import { body, json, route, type RouteCtx } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";

/** Grant or revoke platform super admin. The last super admin can't be removed. */
export const PATCH = route(async (req: NextRequest, { params }: RouteCtx<{ id: string }>) => {
  const a = await requireSuperAdmin(req);
  const { id } = await params;
  const { isSuperAdmin } = await body(req, z.object({ isSuperAdmin: z.boolean() }));
  return json(await tx(async (t) => {
    const [u] = await t`SELECT id, email, is_super_admin FROM users WHERE id = ${id} AND deleted_at IS NULL FOR UPDATE`;
    if (!u) throw notFound("User");
    if (!isSuperAdmin && u.isSuperAdmin) {
      const [{ n }] = await t`SELECT count(*)::int AS n FROM users WHERE is_super_admin`;
      if (n <= 1) throw badRequest("There must be at least one super admin");
    }
    await t`UPDATE users SET is_super_admin = ${isSuperAdmin} WHERE id = ${id}`;
    await audit(t, { workspaceId: null, actor: { id: a.user.id, email: a.user.email }, action: isSuperAdmin ? "platform.superadmin_granted" : "platform.superadmin_revoked", targetType: "user", targetId: id, metadata: { email: u.email } });
    return { id, isSuperAdmin };
  }));
});
