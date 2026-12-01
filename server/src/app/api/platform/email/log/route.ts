import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { json, query, route } from "@/lib/http";
import { requireSuperAdmin } from "@/lib/platform";

/** Recent email deliveries, newest first. ?status=&module=&q=&before=<id> */
export const GET = route(async (req: NextRequest) => {
  await requireSuperAdmin(req);
  const q = query(req, z.object({
    status: z.enum(["sent", "failed", "logged", "skipped"]).optional(), module: z.string().max(20).optional(),
    q: z.string().max(200).optional(), before: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(200).default(50),
  }));
  const db = sql();
  const rows = await db`
    SELECT id, template, module, provider, recipient, subject, status, failover, error, created_at FROM email_log
    WHERE true ${q.status ? db`AND status = ${q.status}` : db``} ${q.module ? db`AND module = ${q.module}` : db``}
      ${q.q ? db`AND (recipient ILIKE ${"%" + q.q + "%"} OR subject ILIKE ${"%" + q.q + "%"})` : db``}
      ${q.before ? db`AND id < ${q.before}` : db``}
    ORDER BY id DESC LIMIT ${q.limit}`;
  return json({ items: rows.map((r) => ({ ...r, id: Number(r.id) })), next: rows.length === q.limit ? Number(rows.at(-1)!.id) : null });
});
