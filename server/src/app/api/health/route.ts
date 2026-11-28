import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [r] = await sql()`SELECT current_setting('server_version') AS pg, now() AS now`;
  return json({ ok: true, postgres: r.pg, time: r.now });
});
