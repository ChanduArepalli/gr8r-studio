import type { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "@/lib/db";
import { json, query, route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { auditCtx } from "@/lib/audit";

const Q = z.object({
  action: z.string().max(80).optional(),        // prefix match: "auth." , "member.role_changed"
  actor: z.string().max(64).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  before: z.coerce.number().int().optional(),   // cursor: id
  limit: z.coerce.number().int().min(1).max(500).default(100),
  format: z.enum(["json", "csv", "ndjson"]).default("json"),
});

/**
 * Workspace audit trail (admins). format=csv|ndjson streams the full filtered range for SIEM import
 * (Splunk, Sentinel, Elastic). Every export is itself audited.
 */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req, "admin");
  const q = query(req, Q);
  const db = sql();
  const where = db`a.workspace_id = ${ctx.workspaceId}
    ${q.action ? db`AND a.action LIKE ${q.action.replace(/[%_]/g, "") + "%"}` : db``}
    ${q.actor ? db`AND a.actor_id = ${q.actor}` : db``}
    ${q.from ? db`AND a.created_at >= ${q.from}` : db``} ${q.to ? db`AND a.created_at < ${q.to}` : db``}`;
  const cols = db`a.id, a.created_at, a.action, a.actor_id, a.actor_email, a.target_type, a.target_id, host(a.ip) AS ip, a.user_agent, a.request_id, a.metadata`;

  if (q.format === "json") {
    const rows = await db`SELECT ${cols} FROM audit_events a WHERE ${where} ${q.before ? db`AND a.id < ${q.before}` : db``}
                          ORDER BY a.id DESC LIMIT ${q.limit}`;
    const events = rows.map((r) => ({ ...r, id: Number(r.id) }));
    return json({ events, next: events.length === q.limit ? events[events.length - 1].id : null });
  }

  await auditCtx(null, ctx, "audit.exported", { type: "workspace", id: ctx.workspaceId }, { format: q.format, action: q.action, from: q.from, to: q.to });
  const enc = new TextEncoder();
  const esc = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : v instanceof Date ? v.toISOString() : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["id", "created_at", "action", "actor_id", "actor_email", "target_type", "target_id", "ip", "user_agent", "request_id", "metadata"];
  const stream = new ReadableStream({
    async start(controller) {
      if (q.format === "csv") controller.enqueue(enc.encode(header.join(",") + "\n"));
      const cursor = db`SELECT ${cols} FROM audit_events a WHERE ${where} ORDER BY a.id`.cursor(500);
      for await (const batch of cursor) {
        let out = "";
        for (const r of batch) {
          const row = { id: Number(r.id), created_at: r.createdAt, action: r.action, actor_id: r.actorId, actor_email: r.actorEmail, target_type: r.targetType,
            target_id: r.targetId, ip: r.ip, user_agent: r.userAgent, request_id: r.requestId, metadata: r.metadata };
          out += q.format === "csv" ? header.map((h) => esc(row[h as keyof typeof row])).join(",") + "\n" : JSON.stringify(row) + "\n";
        }
        controller.enqueue(enc.encode(out));
      }
      controller.close();
    },
  });
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(stream, {
    headers: {
      "content-type": q.format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson",
      "content-disposition": `attachment; filename="gr8r-audit-${stamp}.${q.format === "csv" ? "csv" : "ndjson"}"`,
      "cache-control": "no-store",
    },
  });
});
