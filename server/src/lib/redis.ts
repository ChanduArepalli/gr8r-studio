import Redis from "ioredis";
import { log } from "./logger";

/**
 * Optional Redis. With REDIS_URL set, rate limits and real-time fan-out are shared across all
 * API replicas. Without it the API still works on a single instance (in-memory fallbacks).
 */
const g = globalThis as unknown as { __gr8rRedis?: Redis | null; __gr8rSub?: Redis | null };

export function redis(): Redis | null {
  if (g.__gr8rRedis !== undefined) return g.__gr8rRedis;
  const url = process.env.REDIS_URL;
  g.__gr8rRedis = url ? connect(url, "main") : null;
  return g.__gr8rRedis;
}

/** Dedicated connection for SUBSCRIBE (a subscribed connection can't run other commands). */
export function redisSub(): Redis | null {
  if (g.__gr8rSub !== undefined) return g.__gr8rSub;
  const url = process.env.REDIS_URL;
  g.__gr8rSub = url ? connect(url, "sub") : null;
  return g.__gr8rSub;
}

function connect(url: string, name: string) {
  const r = new Redis(url, { lazyConnect: false, maxRetriesPerRequest: 2, enableOfflineQueue: true, connectionName: `gr8r-${name}` });
  r.on("error", (e) => log.warn({ err: e.message, conn: name }, "redis error"));
  return r;
}
