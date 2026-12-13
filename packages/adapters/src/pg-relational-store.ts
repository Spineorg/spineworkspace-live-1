import type { RelationalStoreAdapter, RelationalStoreBinding } from "./store-contracts";
import {
  createRelationalStoreAdapter,
  type RelationalSqlExecutor,
  type TransactionalSqlExecutor,
} from "./relational-store-core";

/** node-pg `PoolClient` / `Pool` query surface (Postgres-compatible hosts). */
export type PgQueryResult<T = unknown> = { rows: T[] };

export type PgQueryable = {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<PgQueryResult<T>>;
};

export type PgPoolConnectable = PgQueryable & {
  connect(): Promise<PgQueryable & { release(): void }>;
};

/** Postgres-compatible adapter branding (Supabase PG, RDS, Cockroach wire protocol, …). */
export interface PgPostgresAdapter extends RelationalStoreAdapter {}

function clientExecutor(client: PgQueryable): TransactionalSqlExecutor {
  return {
    async executeQuery<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await client.query<T>(sql, params);
      return result.rows;
    },
    async begin(): Promise<void> {
      await client.query("BEGIN");
    },
    async commit(): Promise<void> {
      await client.query("COMMIT");
    },
    async rollback(): Promise<void> {
      await client.query("ROLLBACK");
    },
  };
}

/** Single-connection Postgres-compatible store (no pool). */
export function createPgRelationalStore(client: PgQueryable): PgPostgresAdapter {
  return createRelationalStoreAdapter(clientExecutor(client));
}

export function bindPgRelationalStore(client: PgQueryable): RelationalStoreBinding {
  return {
    adapter: createPgRelationalStore(client),
    transactionSemantics: "atomic",
  };
}

/** Pool-backed store — checks out a dedicated client per transaction. */
export function createPgPoolRelationalStore(pool: PgPoolConnectable): PgPostgresAdapter {
  const poolAdapter: RelationalStoreAdapter = {
    async query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await pool.query<T>(sql, params);
      return result.rows;
    },
    async transaction<T>(fn: (client: RelationalStoreAdapter) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        const txStore = createPgRelationalStore(client);
        await client.query("BEGIN");
        try {
          const result = await fn(txStore);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      } finally {
        client.release();
      }
    },
  };
  return poolAdapter;
}

export function bindPgPoolRelationalStore(pool: PgPoolConnectable): RelationalStoreBinding {
  return {
    adapter: createPgPoolRelationalStore(pool),
    transactionSemantics: "atomic",
  };
}

export function pgPoolExecutor(pool: PgQueryable): RelationalSqlExecutor {
  return {
    async executeQuery<T>(sql: string, params?: unknown[]): Promise<T[]> {
      const result = await pool.query<T>(sql, params);
      return result.rows;
    },
  };
}
