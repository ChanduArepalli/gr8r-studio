import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type z } from "zod";
import { randomUUID } from "node:crypto";
import { ApiError, badRequest } from "./errors";
import { log, reqStore } from "./logger";
import { metrics, routeLabel } from "./metrics";

export type RouteCtx<P extends Record<string, string> = Record<string, string>> = {
  params: Promise<P>;
};

type Handler<P extends Record<string, string>> = (req: NextRequest, ctx: RouteCtx<P>) => Promise<Response>;

export function json(data: unknown, init?: number | ResponseInit) {
  const opts = typeof init === "number" ? { status: init } : init;
  return NextResponse.json(data, opts);
}

export const noContent = () => new NextResponse(null, { status: 204 });

/** Maps PostgreSQL error codes to API errors. */
export function fromPg(err: { code?: string; detail?: string; constraint_name?: string; hint?: string; message: string }): ApiError | null {
  if (err.code === "P0001" && err.hint === "task_tree") return new ApiError(400, "invalid_tree", err.message); // sub-task rules (006)
  switch (err.code) {
    case "23505":
      return new ApiError(409, "conflict", "A record with these values already exists", {
        constraint: err.constraint_name,
      });
    case "23503":
      return new ApiError(400, "invalid_reference", "A referenced record does not exist", {
        constraint: err.constraint_name,
      });
    case "23514":
    case "23502":
    case "22007":
    case "22008":
      return new ApiError(400, "invalid_value", "A value is invalid", { constraint: err.constraint_name });
    case "22P02":
      return new ApiError(400, "invalid_id", "Malformed identifier");
    default:
      return null;
  }
}

/** Wraps a route handler: request id + context, JSON access log, latency metric, uniform errors. */
export function route<P extends Record<string, string> = Record<string, string>>(fn: Handler<P>): Handler<P> {
  return async (req, ctx) => {
    const requestId = req.headers.get("x-request-id")?.slice(0, 64) || randomUUID();
    const started = performance.now();
    const path = req.nextUrl.pathname;
    const rc = {
      requestId,
      ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null,
      userAgent: req.headers.get("user-agent"),
      method: req.method,
      path,
    };
    return reqStore.run(rc, async () => {
      let res: Response;
      try {
        res = await fn(req, ctx);
      } catch (e) {
        res = toErrorResponse(e, req);
      }
      const secs = (performance.now() - started) / 1000;
      metrics.httpDuration.observe({ method: req.method, route: routeLabel(path), status: String(res.status) }, secs);
      if (path !== "/api/health" && path !== "/api/metrics" && path !== "/api/realtime")
        log.info({ method: req.method, path, status: res.status, ms: Math.round(secs * 1000), ip: rc.ip }, "request");
      try {
        res.headers.set("x-request-id", requestId);
      } catch {
        /* immutable headers (redirects) */
      }
      return res;
    });
  };
}

function toErrorResponse(e: unknown, req: NextRequest): Response {
  if (e instanceof ApiError) {
    return json({ error: { code: e.code, message: e.message, details: e.details } }, e.status);
  }
  if (e instanceof ZodError) {
    return json(
      {
        error: {
          code: "validation_failed",
          message: "Request validation failed",
          details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      422,
    );
  }
  const pg = fromPg(e as never);
  if (pg) return json({ error: { code: pg.code, message: pg.message, details: pg.details } }, pg.status);
  log.error({ err: e instanceof Error ? { message: e.message, stack: e.stack } : e, method: req.method, path: req.nextUrl.pathname }, "unhandled error");
  return json({ error: { code: "internal", message: "Internal server error" } }, 500);
}

export async function body<S extends z.ZodType>(req: NextRequest, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  return schema.parse(raw);
}

export function query<S extends z.ZodType>(req: NextRequest, schema: S): z.infer<S> {
  const obj: Record<string, string | string[]> = {};
  for (const key of new Set(req.nextUrl.searchParams.keys())) {
    const all = req.nextUrl.searchParams.getAll(key);
    obj[key] = all.length > 1 ? all : all[0];
  }
  return schema.parse(obj);
}
