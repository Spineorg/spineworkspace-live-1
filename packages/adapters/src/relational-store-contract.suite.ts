import { expect } from "vitest";

import type { RelationalStoreAdapter } from "./store-contracts";

export type RelationalStoreFactory = () => RelationalStoreAdapter;

/** Shared behavioral assertions (call from vitest `describe` blocks). */
export async function assertRelationalStoreQueryContract(
  createStore: RelationalStoreFactory,
): Promise<void> {
  const store = createStore();
  const rows = await store.query<{ n: number }>("SELECT $1::int AS n", [7]);
  expect(rows).toEqual([{ n: 7 }]);
}

export async function assertRelationalStoreTransactionContract(
  createStore: RelationalStoreFactory,
): Promise<void> {
  const store = createStore();
  const seen: number[] = [];
  await store.transaction(async (tx) => {
    const a = await tx.query<{ n: number }>("SELECT $1::int AS n", [1]);
    const b = await tx.query<{ n: number }>("SELECT $1::int AS n", [2]);
    seen.push(a[0]?.n ?? 0, b[0]?.n ?? 0);
  });
  expect(seen).toEqual([1, 2]);
}

export async function assertRelationalStoreRollbackContract(
  createStore: RelationalStoreFactory,
): Promise<void> {
  const store = createStore();
  await expect(
    store.transaction(async (tx) => {
      await tx.query("SELECT 1");
      throw new Error("contract rollback probe");
    }),
  ).rejects.toThrow(/contract rollback probe/);
}
