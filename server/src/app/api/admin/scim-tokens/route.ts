import type { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sql } from "@/lib/db";
import { body, json, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { withCtx } from "@/lib/handlers";
import { sha256 } from "@/lib/crypto";
import { auditCtx } from "@/lib/audit";
import { publicUrl } from "@/lib/sso";

export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req, "admin");
  const tokens = await sql()`SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM scim_tokens
                             WHERE workspace_id = ${ctx.workspaceId} ORDER BY created_at DESC`;
  return json({ baseUrl: `${publicUrl()}/api/scim/v2`, tokens });
});

/** Creates a SCIM token. The plaintext is returned once and never stored. */
export const POST = route(async (req: NextRequest) => {
  const { name } = await body(req, z.object({ name: z.string().trim().min(1).max(80).default("Identity provider") }));
  const token = "gr8r_scim_" + randomBytes(32).toString("base64url");
  const out = await withCtx(req, async (t, ctx) => {
    const [r] = await t`INSERT INTO scim_tokens (workspace_id, name, token_hash, prefix, created_by)
                        VALUES (${ctx.workspaceId}, ${name}, ${sha256(token)}, ${token.slice(0, 14)}, ${ctx.user.id}) RETURNING id`;
    await auditCtx(t, ctx, "scim.token_created", { type: "scim_token", id: r.id }, { name });
    return { id: r.id };
  }, "admin");
  return json({ ...out, name, token, baseUrl: `${publicUrl()}/api/scim/v2` }, 201);
});
