import type { RelationalStoreAdapter } from "./store-contracts";

/** Minimal SQL executor — Neon HTTP driver, node-pg, or test doubles. */
export interface RelationalSqlExecutor {
  executeQuery<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface TransactionalSqlExecutor extends RelationalSqlExecutor {
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

function isTransactional(executor: RelationalSqlExecutor): executor is TransactionalSqlExecutor {
  return (
    typeof (executor as TransactionalSqlExecutor).begin === "function" &&
    typeof (executor as TransactionalSqlExecutor).commit === "function" &&
    typeof (executor as TransactionalSqlExecutor).rollback === "function"
  );
}

export function createRelationalStoreAdapter(executor: RelationalSqlExecutor): RelationalStoreAdapter {
  const adapter: RelationalStoreAdapter = {
    async query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]> {
      return executor.executeQuery<T>(sql, params);
    },
    /**
     * When the executor is not transactional, runs `fn` without BEGIN/COMMIT —
     * see {@link RelationalTransactionSemantics} `passthrough` on the binding.
     */
    async transaction<T>(fn: (client: RelationalStoreAdapter) => Promise<T>): Promise<T> {
      if (!isTransactional(executor)) {
        return fn(adapter);
      }
      await executor.begin();
      try {
        const result = await fn(adapter);
        await executor.commit();
        return result;
      } catch (error) {
        await executor.rollback();
        throw error;
      }
    },
  };
  return adapter;
}
