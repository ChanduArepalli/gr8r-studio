import { EventEmitter } from "node:events";
import { redis, redisSub } from "./redis";
import { log } from "./logger";

/**
 * Real-time change signals. Writers publish "workspace X changed (by user Y)"; every API replica
 * relays it to its open SSE connections for that workspace; clients then re-fetch /api/state with
 * their own permissions. No data travels over the channel, so nothing can leak across visibility rules.
 */
export type Signal = { ws: string; by: string; sid?: string; kinds: string[]; at: number };

const CHANNEL = "gr8r:changes";
const g = globalThis as unknown as { __gr8rBus?: EventEmitter; __gr8rBusReady?: boolean };
const bus = (g.__gr8rBus ??= new EventEmitter().setMaxListeners(0));

function ensureSubscribed() {
  if (g.__gr8rBusReady) return;
  g.__gr8rBusReady = true;
  const sub = redisSub();
  if (!sub) return;
  sub.subscribe(CHANNEL).catch((e) => log.error({ err: e.message }, "realtime subscribe failed"));
  sub.on("message", (_c, msg) => {
    try {
      const s = JSON.parse(msg) as Signal;
      bus.emit(s.ws, s);
    } catch {
      /* ignore malformed */
    }
  });
}

export async function publish(s: Omit<Signal, "at">) {
  const sig: Signal = { ...s, at: Date.now() };
  const r = redis();
  if (r) {
    try {
      await r.publish(CHANNEL, JSON.stringify(sig));
      return;
    } catch (e) {
      log.warn({ err: (e as Error).message }, "realtime publish failed; local only");
    }
  }
  bus.emit(sig.ws, sig);
}

export function subscribe(ws: string, fn: (s: Signal) => void) {
  ensureSubscribed();
  bus.on(ws, fn);
  return () => bus.off(ws, fn);
}
