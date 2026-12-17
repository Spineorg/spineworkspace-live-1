/**
 * Read-only Postgres access for the Platform Console.
 *
 * Two distinct databases back the console and they are never interchangeable:
 *
 *   - `SPINE_DATABASE_URL` — the canonical Spine database (platform.*, spine.*,
 *     public.*). This is the durable record of tenants, configuration, runtime
 *     state, reconciliation and audit.
 *   - `DATABASE_URL` — the identity database (neon_auth.*). This is the verified
 *     identity and session authority.
 *
 * Both are resolved from the environment. A missing connection string is a
 * first-class outcome (`not-configured`), never a silent fallback to a default
 * host or an in-memory substitute.
 */

import "server-only";
import { Pool, type PoolClient } from "pg";

export type DatabaseId = "canonical" | "identity";

const CONNECTION_ENV: Record<DatabaseId, string> = {
  canonical: "SPINE_DATABASE_URL",
  identity: "DATABASE_URL",
};

const pools = new Map<DatabaseId, Pool>();

export function connectionStringFor(id: DatabaseId): string | null {
  const raw = process.env[CONNECTION_ENV[id]]?.trim();
  return raw ? raw : null;
}

export function isDatabaseConfigured(id: DatabaseId): boolean {
  return connectionStringFor(id) !== null;
}

function poolFor(id: DatabaseId): Pool | null {
  const existing = pools.get(id);
  if (existing) return existing;
  const connectionString = connectionStringFor(id);
  if (!connectionString) return null;
  const pool = new Pool({
    connectionString,
    max: 4,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
    ssl: { rejectUnauthorized: false },
  });
  // A pool-level error must not crash the console process.
  pool.on("error", () => undefined);
  pools.set(id, pool);
  return pool;
}

export interface QueryOutcome<T> {
  ok: boolean;
  rows: T[];
  /** Present when the query could not run at all. */
  error?: string;
  /** True when the database is not configured for this deployment. */
  notConfigured?: boolean;
}

/**
 * Run a parameterised read. Callers must pass values through `params`; no
 * caller-supplied string is ever interpolated into SQL.
 */
export async function readQuery<T>(
  id: DatabaseId,
  sql: string,
  params: readonly unknown[] = []
): Promise<QueryOutcome<T>> {
  const pool = poolFor(id);
  if (!pool) {
    return { ok: false, rows: [], notConfigured: true, error: `${CONNECTION_ENV[id]} is not set.` };
  }
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    const result = await client.query(sql, params as unknown[]);
    return { ok: true, rows: result.rows as T[] };
  } catch (error) {
    return {
      ok: false,
      rows: [],
      error: error instanceof Error ? error.message : "Query failed.",
    };
  } finally {
    client?.release();
  }
}

/** True when a relation exists, so the console can distinguish "empty" from "absent". */
export async function relationExists(
  id: DatabaseId,
  schema: string,
  table: string
): Promise<boolean> {
  const outcome = await readQuery<{ present: boolean }>(
    id,
    `select exists (
       select 1 from information_schema.tables
       where table_schema = $1 and table_name = $2
     ) as present`,
    [schema, table]
  );
  return outcome.ok && outcome.rows[0]?.present === true;
}
