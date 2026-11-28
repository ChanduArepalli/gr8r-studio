import type { NextRequest } from "next/server";
import { route } from "@/lib/http";
import { oidcCallback, STATE_COOKIE } from "@/lib/sso";
import { finishSso, ssoFailure } from "@/lib/sso-http";

export const GET = route(async (req: NextRequest) => {
  try {
    const r = await oidcCallback(req.nextUrl.searchParams, req.cookies.get(STATE_COOKIE)?.value);
    return await finishSso(req, r.connection, r, r.returnTo);
  } catch (e) {
    return ssoFailure(e);
  }
});
