import pino from "pino";
import { AsyncLocalStorage } from "node:async_hooks";

/** Per-request context, available anywhere in the call chain (audit, logs). */
export type ReqCtx = { requestId: string; ip: string | null; userAgent: string | null; method: string; path: string };
export const reqStore = new AsyncLocalStorage<ReqCtx>();
export const reqCtx = () => reqStore.getStore();

/** JSON logs to stdout (12-factor). Docker / Loki / CloudWatch / Datadog pick them up as-is. */
export const log = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug"),
  base: { service: "gr8r-api", version: process.env.APP_VERSION ?? "dev" },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: { paths: ["password", "*.password", "token", "*.token", "secret", "*.secret", "authorization", "cookie"], censor: "[redacted]" },
  mixin() {
    const c = reqStore.getStore();
    return c ? { requestId: c.requestId } : {};
  },
});
