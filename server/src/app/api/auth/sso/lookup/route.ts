import type { NextRequest } from "next/server";
import { json, route } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/auth";
import { connectionForEmail } from "@/lib/sso";

/** Does this email's domain sign in with SSO? Used by the login screen. */
export const GET = route(async (req: NextRequest) => {
  await rateLimit(`sso-lookup:${clientIp(req)}`, 60, 60_000);
  const email = (req.nextUrl.searchParams.get("email") ?? "").trim().toLowerCase();
  const c = email.includes("@") ? await connectionForEmail(email) : null;
  return json(c ? { sso: true, name: c.name, type: c.type, enforced: c.enforce } : { sso: false });
});
