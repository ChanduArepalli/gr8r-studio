import type { NextRequest } from "next/server";
import { sql, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { applyUser, emailFrom, listResponse, nameFrom, parseFilter, scimJson, scimRoute, ScimError, toScimUser, userQuery } from "@/lib/scim";

export const GET = scimRoute(async (req: NextRequest, s) => {
  const p = req.nextUrl.searchParams;
  const startIndex = Math.max(1, Number(p.get("startIndex") ?? 1));
  const count = Math.min(200, Math.max(0, Number(p.get("count") ?? 100)));
  const db = sql();
  let where = db``;
  for (const f of parseFilter(p.get("filter"))) {
    if (f.attr === "username" || f.attr === "emails.value" || f.attr === 'emails[type eq "work"].value') where = db`${where} AND u.email = ${f.value.toLowerCase()}`;
    else if (f.attr === "externalid") where = db`${where} AND m.external_id = ${f.value}`;
    else if (f.attr === "id") where = db`${where} AND u.id = ${f.value}`;
    else throw new ScimError(400, `Unsupported filter attribute ${f.attr}`, "invalidFilter");
  }
  const all = await userQuery(db, s.workspaceId, db`${where} AND u.deleted_at IS NULL ORDER BY m.joined_at, u.id`);
  return scimJson(listResponse(all.slice(startIndex - 1, startIndex - 1 + count).map(toScimUser), all.length, startIndex));
});

export const POST = scimRoute(async (req: NextRequest, s) => {
  const b = (await req.json()) as Record<string, unknown>;
  const email = emailFrom(b);
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new ScimError(400, "userName or emails[0].value must be an email address", "invalidValue");
  const name = nameFrom(b, email.split("@")[0]);
  const id = await tx(async (t) => {
    let [u] = await t<{ id: string }[]>`SELECT id FROM users WHERE email = ${email}`;
    if (u) {
      const [m] = await t`SELECT status FROM workspace_members WHERE workspace_id = ${s.workspaceId} AND user_id = ${u.id}`;
      if (m && m.status !== "deactivated") throw new ScimError(409, "User already exists in this workspace", "uniqueness");
    } else {
      [u] = await t<{ id: string }[]>`INSERT INTO users (email, name, title, email_verified_at) VALUES (${email}, ${name}, ${String(b.title ?? "Member")}, now()) RETURNING id`;
    }
    await t`INSERT INTO workspace_members (workspace_id, user_id, role, status, external_id, provisioned_by)
            VALUES (${s.workspaceId}, ${u.id}, 'member', ${b.active === false ? "deactivated" : "active"}, ${(b.externalId as string) ?? null}, 'scim')
            ON CONFLICT (workspace_id, user_id) DO UPDATE SET status = excluded.status, external_id = excluded.external_id`;
    await applyUser(t, s.workspaceId, u.id, { name, title: b.title as string | undefined }, s.tokenId);
    await audit(t, { workspaceId: s.workspaceId, action: "member.provisioned", targetType: "user", targetId: u.id, metadata: { via: "scim", email, token: s.tokenId } });
    return u.id;
  });
  const [r] = await userQuery(sql(), s.workspaceId, sql()`AND u.id = ${id}`);
  return scimJson(toScimUser(r), 201, { location: toScimUser(r).meta.location });
});
