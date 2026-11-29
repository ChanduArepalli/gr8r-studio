import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { redis } from "@/lib/redis";
import { storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Readiness: database, Redis (if configured) and blob storage must all answer. 503 otherwise. */
export const GET = route(async () => {
  const checks: Record<string, string> = {};
  const run = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
      checks[name] = "ok";
    } catch (e) {
      checks[name] = (e as Error).message || "error";
    }
  };
  await Promise.all([
    run("database", () => sql()`SELECT 1`),
    run("migrations", async () => {
      const [r] = await sql()`SELECT count(*)::int AS n FROM schema_migrations`;
      if (r.n < 3) throw new Error("pending migrations");
    }),
    redis() ? run("redis", () => redis()!.ping()) : Promise.resolve((checks.redis = "disabled")),
    storage().then((d) => run(`storage:${d.name}`, () => d.check())).catch((e) => void (checks.storage = (e as Error).message)),
  ]);
  const ok = Object.values(checks).every((v) => v === "ok" || v === "disabled");
  return json({ ok, checks, version: process.env.APP_VERSION ?? "dev" }, ok ? 200 : 503);
});
