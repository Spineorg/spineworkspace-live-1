/** Request-local TCP queries for Hyperdrive; Neon HTTP for direct URLs only. */
import { Client } from "pg";
import { neon } from "@neondatabase/serverless";
import { resolveDatabaseUrl } from "./canonical-writer";

export interface CanonicalDatabaseEnv {
  DATABASE_URL?: unknown;
  HYPERDRIVE?: { connectionString?: string };
}
type Rows = Record<string, unknown>[];
type Query = Promise<Rows>;
export type CanonicalSql = ((strings: TemplateStringsArray, ...values: unknown[]) => Query) & {
  transaction(queries: unknown[], options?: { isolationLevel?: string }): Promise<unknown>;
};

export function hasCanonicalDatabase(env: CanonicalDatabaseEnv): boolean {
  return Boolean(env.HYPERDRIVE?.connectionString?.trim() || env.DATABASE_URL);
}

export async function createCanonicalSql(env: CanonicalDatabaseEnv): Promise<CanonicalSql> {
  const connectionString = await resolveDatabaseUrl(env);
  if (!connectionString) throw new Error("canonical_database_not_configured");
  if (!env.HYPERDRIVE?.connectionString?.trim())
    return neon(connectionString) as unknown as CanonicalSql;

  async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({
      connectionString,
      connectionTimeoutMillis: 5000,
      query_timeout: 8000,
    });
    try {
      await client.connect();
      return await run(client);
    } finally {
      // A socket belongs to this request only; upstream pooling is Hyperdrive's.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        client.end().catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 1000);
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
    }
  }

  const descriptors = new WeakMap<object, { text: string; values: unknown[]; started: boolean }>();
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]): Query => {
    if (!Array.isArray(strings) || !Array.isArray(strings.raw))
      throw new Error("canonical_sql_requires_tagged_template");
    const descriptor = {
      text: strings.map((s, i) => s + (i < values.length ? `$${i + 1}` : "")).join(""),
      values,
      started: false,
    };
    let result: Promise<Rows> | undefined;
    const execute = () => {
      if (!result) {
        if (descriptor.started)
          return Promise.reject(new Error("canonical_query_already_consumed"));
        descriptor.started = true;
        result = withClient(
          async (client) => (await client.query(descriptor.text, descriptor.values)).rows
        );
      }
      return result;
    };
    // Deliberately not async: Promise assimilation would execute before BEGIN.
    const query: Query = {
      then: (yes, no) => execute().then(yes, no),
      catch: (no) => execute().catch(no),
      finally: (done) => execute().finally(done),
      [Symbol.toStringTag]: "Promise",
    };
    descriptors.set(query, descriptor);
    return query;
  }) as CanonicalSql;
  sql.transaction = async (queries, options) => {
    if (options?.isolationLevel && options.isolationLevel !== "ReadCommitted")
      throw new Error("unsupported_canonical_transaction_isolation");
    const batch = queries.map((query) =>
      typeof query === "object" && query !== null ? descriptors.get(query) : undefined
    );
    if (batch.some((query) => !query || query.started) || new Set(batch).size !== batch.length)
      throw new Error("canonical_transaction_requires_fresh_queries");
    for (const query of batch) query!.started = true;
    return withClient(async (client) => {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      try {
        const rows: Rows[] = [];
        for (const query of batch) rows.push((await client.query(query!.text, query!.values)).rows);
        await client.query("COMMIT");
        return rows;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    });
  };
  return sql;
}
