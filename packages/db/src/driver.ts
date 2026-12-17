/**
 * Abstract Database & Storage Driver Interfaces
 * Allows switching backend providers (Neon, PostgreSQL, D1, Supabase, Cloudflare KV, R2, S3)
 * via environment configuration without hardcoding infrastructure in application code.
 */

export interface QueryOptions {
  params?: unknown[];
  timeoutMs?: number;
}

export interface RelationalDriver {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<{ rowsAffected: number }>;
  transaction<T>(fn: (tx: RelationalDriver) => Promise<T>): Promise<T>;
}

export interface KeyValueDriver {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface ObjectStorageDriver {
  get(key: string): Promise<ArrayBuffer | null>;
  put(key: string, data: ArrayBuffer | string, contentType?: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface VectorStorageDriver {
  upsert(id: string, vector: number[], metadata?: Record<string, unknown>): Promise<void>;
  query(
    vector: number[],
    topK: number
  ): Promise<Array<{ id: string; score: number; metadata?: Record<string, unknown> }>>;
}

export interface InfrastructureDrivers {
  relational: RelationalDriver;
  kv: KeyValueDriver;
  storage: ObjectStorageDriver;
  vector?: VectorStorageDriver;
}
