import type { NextRequest } from "next/server";
import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { clearSessionCookie, getAuth } from "@/lib/auth";
import { audit } from "@/lib/audit";

export const POST = route(async (req: NextRequest) => {
  const a = await getAuth(req);
  if (a) {
    await sql()`UPDATE sessions SET revoked_at = now() WHERE id = ${a.sessionId}`;
    await audit(null, { actor: { id: a.user.id, email: a.user.email }, action: "auth.logout" });
  }
  const res = json({ ok: true });
  clearSessionCookie(res);
  return res;
});
