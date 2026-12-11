import type { SqlStore, SqlStatement } from "@spineworkspace/contracts/infrastructure";

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

export interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatement;
}

export function createCloudflareD1SqlStore(db: D1DatabaseBinding): SqlStore {
  return {
    prepare(statement: string): SqlStatement {
      const stmt = db.prepare(statement);
      return {
        bind(...values: unknown[]) {
          const bound = stmt.bind(...values);
          return {
            all<T = unknown>() {
              return bound.all<T>();
            },
            run() {
              return bound.run();
            },
          };
        },
      };
    },
  };
}
