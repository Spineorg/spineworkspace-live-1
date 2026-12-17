/**
 * Plane 1 — Infrastructure store contracts.
 *
 * See ADR-2026-10-07-01. Product logic (plane 3) must not depend on provider
 * brand types (Neon, Supabase, …); deployments bind implementations underneath.
 */

/** Discriminator for relational bindings in deployment manifests (not runtime SSOT). */
export type RelationalStoreProviderId =
  | "neon"
  | "supabase-postgres"
  | "azure-postgres"
  | "aws-rds-postgres"
  | "cockroachdb";

export type CacheStoreProviderId = "redis" | "upstash" | "cloudflare-kv";

export type BlobStoreProviderId = "r2" | "s3" | "azure-blob";

export const ADAPTER_PLANE = {
  infrastructure: "infrastructure",
  source: "source",
  canonical: "canonical",
} as const;

export type AdapterPlane = (typeof ADAPTER_PLANE)[keyof typeof ADAPTER_PLANE];

/**
 * Durable SQL-shaped structured storage (Postgres-family and compatible).
 * Maps to Business Context / control-plane relational rows per deployment ADR.
 */
/**
 * - `atomic`: `transaction()` runs BEGIN/COMMIT/ROLLBACK on a dedicated connection.
 * - `passthrough`: `transaction()` invokes the callback on the same adapter without
 *   database-level atomicity (e.g. Neon serverless HTTP — no multi-statement txn).
 */
export type RelationalTransactionSemantics = "atomic" | "passthrough";

export interface RelationalStoreBinding {
  adapter: RelationalStoreAdapter;
  transactionSemantics: RelationalTransactionSemantics;
}

export interface RelationalStoreAdapter {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(fn: (client: RelationalStoreAdapter) => Promise<T>): Promise<T>;
}

/**
 * Non-authoritative acceleration / ephemeral key-value (Redis, KV, Upstash).
 */
export interface CacheStoreAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
}

/**
 * Object/blob storage for artifacts and evidence (R2, S3-class).
 */
export interface BlobStoreAdapter {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  signedGetUrl?(key: string, expiresInSeconds: number): Promise<string>;
}
