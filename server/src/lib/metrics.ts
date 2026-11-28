import client from "prom-client";

const g = globalThis as unknown as { __gr8rMetrics?: ReturnType<typeof create> };

function create() {
  const registry = new client.Registry();
  registry.setDefaultLabels({ service: "gr8r-api" });
  client.collectDefaultMetrics({ register: registry });
  const httpDuration = new client.Histogram({
    name: "http_request_duration_seconds",
    help: "API request latency",
    labelNames: ["method", "route", "status"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  const c = (name: string, help: string, labelNames: string[] = []) => new client.Counter({ name, help, labelNames, registers: [registry] });
  const counters = {
    logins: c("auth_logins_total", "Sign-in attempts", ["method", "result"]),
    syncOps: c("sync_ops_total", "Sync operations", ["collection", "op", "result"]),
    rateLimited: c("rate_limited_total", "Requests rejected by rate limiting", ["bucket"]),
    uploads: c("file_uploads_bytes_total", "Uploaded bytes"),
    realtime: new client.Gauge({ name: "realtime_connections", help: "Open SSE connections", registers: [registry] }),
    jobs: c("jobs_runs_total", "Background job runs", ["job", "result"]),
  };
  return { registry, httpDuration, counters };
}

export const metrics = (g.__gr8rMetrics ??= create());
export const counters = metrics.counters;

/** Collapses ids out of paths so metric cardinality stays bounded. */
export function routeLabel(path: string) {
  return path
    .split("/")
    .map((seg, i) => (i > 2 && /[0-9]/.test(seg) && seg.length > 2 ? ":id" : seg))
    .join("/");
}
