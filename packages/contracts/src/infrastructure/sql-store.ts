/**
 * Lightweight operational SQL at the edge — D1/Hyperdrive via adapter only.
 */

export interface SqlStatement {
  bind(...values: unknown[]): {
    all<T = unknown>(): Promise<{ results: T[] }>;
    run(): Promise<{ success: boolean }>;
  };
}

export interface SqlStore {
  prepare(statement: string): SqlStatement;
}
