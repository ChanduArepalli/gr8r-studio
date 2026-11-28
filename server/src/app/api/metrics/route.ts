import type { NextRequest } from "next/server";
import { metrics } from "@/lib/metrics";
import { route } from "@/lib/http";
import { notFound } from "@/lib/errors";

export const dynamic = "force-dynamic";

const PRIVATE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd|::ffff:(127|10|192\.168)\.)/i;

/**
 * Prometheus scrape endpoint. With METRICS_TOKEN set, requires `Authorization: Bearer <token>`.
 * Without it, only callers on private / loopback addresses (e.g. Prometheus inside the Docker
 * network) are served — public traffic arriving through Caddy carries the real client IP.
 */
export const GET = route(async (req: NextRequest) => {
  const token = process.env.METRICS_TOKEN;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
  if (token ? req.headers.get("authorization") !== `Bearer ${token}` : !PRIVATE.test(ip)) throw notFound("Page");
  return new Response(await metrics.registry.metrics(), { headers: { "content-type": metrics.registry.contentType } });
});
