import type { NextRequest } from "next/server";
import { route } from "@/lib/http";
import { requireWorkspace } from "@/lib/access";
import { subscribe } from "@/lib/realtime";
import { counters } from "@/lib/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events stream of change signals for the active workspace.
 *   event: change   data: {"by":"m2","sid":"se…","kinds":["tasks"],"at":1764…}
 * Clients ignore signals carrying their own session id and re-fetch /api/state otherwise.
 * nginx/Caddy must not buffer this route (configured in docker/).
 */
export const GET = route(async (req: NextRequest) => {
  const ctx = await requireWorkspace(req);
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          cleanup();
        }
      };
      send(`retry: 5000\nevent: ready\ndata: {"ws":"${ctx.workspaceId}"}\n\n`);
      const unsub = subscribe(ctx.workspaceId, (s) => send(`event: change\ndata: ${JSON.stringify({ by: s.by, sid: s.sid, kinds: s.kinds, at: s.at })}\n\n`));
      const hb = setInterval(() => send(`: ping\n\n`), 25_000);
      // Sessions can be revoked: re-check periodically and close the stream if so.
      const recheck = setInterval(async () => {
        try {
          await requireWorkspace(req);
        } catch {
          send(`event: end\ndata: {}\n\n`);
          cleanup();
          try { controller.close(); } catch { /* closed */ }
        }
      }, 5 * 60_000);
      counters.realtime.inc();
      let done = false;
      cleanup = () => {
        if (done) return;
        done = true;
        unsub();
        clearInterval(hb);
        clearInterval(recheck);
        counters.realtime.dec();
      };
      req.signal.addEventListener("abort", () => cleanup());
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
});
