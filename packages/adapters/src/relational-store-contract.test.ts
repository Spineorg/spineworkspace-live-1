import { describe, it } from "vitest";

import { createNeonRelationalStore } from "./neon-relational-store";
import { createPgPoolRelationalStore, createPgRelationalStore } from "./pg-relational-store";
import type { PgPoolConnectable, PgQueryable } from "./pg-relational-store";
import {
  assertRelationalStoreQueryContract,
  assertRelationalStoreRollbackContract,
  assertRelationalStoreTransactionContract,
  type RelationalStoreFactory,
} from "./relational-store-contract.suite";

type Row = { n: number };

function createInMemoryPgClient(): PgQueryable & { release(): void } {
  return {
    release() {},
    async query<T = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> {
      const normalized = sql.trim().toUpperCase();
      if (normalized === "BEGIN" || normalized === "COMMIT" || normalized === "ROLLBACK") {
        return { rows: [] };
      }
      if (normalized.startsWith("SELECT")) {
        const value = Number(params?.[0] ?? 0);
        return { rows: [{ n: value } as T] };
      }
      throw new Error(`unsupported in-memory SQL: ${sql}`);
    },
  };
}

function createInMemoryPgPool(): PgPoolConnectable {
  return {
    async query<T = Row>(sql: string, params?: unknown[]) {
      const client = createInMemoryPgClient();
      return client.query<T>(sql, params);
    },
    async connect() {
      return createInMemoryPgClient();
    },
  };
}

const createNeonTestDouble: RelationalStoreFactory = () =>
  createNeonRelationalStore(async (sql, params) => {
    if (sql.trim().toUpperCase().startsWith("SELECT")) {
      return [{ n: Number(params?.[0] ?? 0) }];
    }
    return [];
  });

function registerContractSuite(label: string, createStore: RelationalStoreFactory): void {
  describe(`RelationalStoreAdapter contract — ${label}`, () => {
    it("query forwards SQL and params to the executor", () =>
      assertRelationalStoreQueryContract(createStore));
    it("transaction runs nested queries on the same adapter surface", () =>
      assertRelationalStoreTransactionContract(createStore));
    it("transaction propagates errors after rollback semantics", () =>
      assertRelationalStoreRollbackContract(createStore));
  });
}

describe("relational store portability (G-24)", () => {
  registerContractSuite("Neon parameterized SQL", createNeonTestDouble);
  registerContractSuite("node-pg client", () => createPgRelationalStore(createInMemoryPgClient()));
  registerContractSuite("node-pg pool", () => createPgPoolRelationalStore(createInMemoryPgPool()));
});
