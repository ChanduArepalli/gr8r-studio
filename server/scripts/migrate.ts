/**
 * Minimal, transactional SQL migration runner.
 *   tsx scripts/migrate.ts          apply pending migrations
 *   tsx scripts/migrate.ts --reset  DROP everything in the public schema first (dev only)
 */
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.MIGRATIONS_DIR ?? path.resolve(here, "../db/migrations");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const sql = postgres(url, { max: 1, onnotice: () => {} });

async function main() {
  if (process.argv.includes("--reset")) {
    if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
      throw new Error("Refusing to reset in production without --force");
    }
    console.log("! resetting schema public");
    await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  }

  // Serialize concurrent runners (e.g. several API replicas booting at once)
  await sql`SELECT pg_advisory_lock(727272)`;
  try {
    await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
    const applied = new Map(
      (await sql<{ name: string; checksum: string }[]>`SELECT name, checksum FROM schema_migrations`).map((r) => [
        r.name,
        r.checksum,
      ]),
    );
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    let n = 0;
    for (const f of files) {
      const text = await readFile(path.join(dir, f), "utf8");
      const sum = createHash("sha256").update(text).digest("hex");
      if (applied.has(f)) {
        if (applied.get(f) !== sum) console.warn(`! ${f} changed after it was applied (checksum mismatch)`);
        continue;
      }
      process.stdout.write(`→ ${f} ... `);
      await sql.begin(async (t) => {
        await t.unsafe(text);
        await t`INSERT INTO schema_migrations (name, checksum) VALUES (${f}, ${sum})`;
      });
      console.log("ok");
      n++;
    }
    console.log(n ? `✓ applied ${n} migration(s)` : "✓ database is up to date");
  } finally {
    await sql`SELECT pg_advisory_unlock(727272)`;
  }
}

main()
  .catch((e) => {
    console.error("✗ migration failed:", e.message);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
