import postgres from "postgres";
import { env } from "./env";

type Sql = postgres.Sql<Record<string, never>>;
export type Tx = postgres.TransactionSql<Record<string, never>>;
export type Db = Sql | Tx;

const globalForDb = globalThis as unknown as { __gr8rSql?: Sql };

function create(): Sql {
  const e = env();
  return postgres(e.DATABASE_URL, {
    max: e.DATABASE_POOL_MAX,
    idle_timeout: 30,
    connect_timeout: 10,
    prepare: true,
    // snake_case column names -> camelCase keys. Column names only: JSON values (prefs, extra, reactions)
    // must round-trip byte-for-byte, so no value transform.
    transform: { column: { from: postgres.toCamel, to: postgres.fromCamel } },
    types: {
      // keep DATE columns as 'YYYY-MM-DD' strings instead of JS Dates shifted by timezone
      date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
      // numeric -> number
      numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
    },
    onnotice: () => {},
  }) as unknown as Sql;
}

/** Singleton pool (survives Next.js dev hot reloads). */
export function sql(): Sql {
  if (!globalForDb.__gr8rSql) globalForDb.__gr8rSql = create();
  return globalForDb.__gr8rSql;
}

export async function tx<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  return sql().begin((t) => fn(t as Tx)) as Promise<T>;
}
