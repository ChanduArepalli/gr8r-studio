import { redis } from "./redis";
import { tooMany } from "./errors";
import { counters } from "./metrics";

const mem = new Map<string, { n: number; reset: number }>();

/** Fixed-window limiter. Shared via Redis when configured, per-process otherwise. Fails open if Redis is down. */
export async function rateLimit(key: string, limit: number, windowMs: number) {
  const r = redis();
  let n: number;
  if (r) {
    try {
      const k = `rl:${key}`;
      const res = await r.multi().incr(k).pexpire(k, windowMs, "NX").exec();
      n = Number(res?.[0]?.[1] ?? 0);
    } catch {
      return; // availability over strictness
    }
  } else {
    const now = Date.now();
    const b = mem.get(key);
    if (!b || b.reset < now) {
      mem.set(key, { n: 1, reset: now + windowMs });
      if (mem.size > 50_000) for (const [k, v] of mem) if (v.reset < now) mem.delete(k);
      return;
    }
    n = ++b.n;
  }
  if (n > limit) {
    counters.rateLimited.inc({ bucket: key.split(":")[0] });
    throw tooMany();
  }
}
