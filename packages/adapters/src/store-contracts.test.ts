import { describe, expect, it } from "vitest";
import type { BlobStoreAdapter, CacheStoreAdapter, RelationalStoreAdapter } from "./store-contracts";
import { createNeonRelationalStore } from "./neon-relational-store";
import type { NeonAdapter } from "./neon";
import type { PgPostgresAdapter } from "./pg-relational-store";
import { createPgRelationalStore } from "./pg-relational-store";
import type { RedisAdapter } from "./redis";
import type { R2Adapter } from "./r2";
import { asInfrastructureStoreBindings } from "./status";

/** Structural assignability — provider-branded types must satisfy store contracts. */
describe("store-contracts (plane 1)", () => {
  it("NeonAdapter satisfies RelationalStoreAdapter", () => {
    const neon: NeonAdapter = createNeonRelationalStore(async () => []);
    expect(neon.query).toBeTypeOf("function");
  });

  it("PgPostgresAdapter satisfies RelationalStoreAdapter", () => {
    const pg: PgPostgresAdapter = createPgRelationalStore({
      query: async () => ({ rows: [] }),
    });
    expect(pg.transaction).toBeTypeOf("function");
  });

  it("RedisAdapter satisfies CacheStoreAdapter", () => {
    const cache: CacheStoreAdapter = {
      get: async () => null,
      set: async () => {},
      del: async () => {},
    };
    const redis: RedisAdapter = cache;
    expect(redis).toBeDefined();
  });

  it("R2Adapter satisfies BlobStoreAdapter", () => {
    const blob: BlobStoreAdapter = {
      put: async () => {},
      get: async () => null,
      signedGetUrl: async () => "https://example.test/signed",
    };
    const r2: R2Adapter = {
      put: blob.put,
      get: blob.get,
      signedGetUrl: blob.signedGetUrl!,
    };
    expect(r2).toBeDefined();
  });

  it("asInfrastructureStoreBindings maps legacy ServiceAdapters keys", () => {
    const neon: RelationalStoreAdapter = {
      query: async () => [],
      transaction: async (fn) => fn(neon),
    };
    const redis = { get: async () => null, set: async () => {}, del: async () => {} };
    const r2 = {
      put: async () => {},
      get: async () => null,
      signedGetUrl: async () => "https://example.test",
    };
    const mapped = asInfrastructureStoreBindings({
      neon,
      redis,
      r2,
      blob: { upload: async () => "", signedUrl: async () => "" },
      aiGateway: { complete: async () => "", stream: async () => ({ async *[Symbol.asyncIterator]() {} }) },
    });
    expect(mapped.relational).toBe(neon);
    expect(mapped.cache).toBe(redis);
    expect(mapped.blobStore).toBe(r2);
  });
});
