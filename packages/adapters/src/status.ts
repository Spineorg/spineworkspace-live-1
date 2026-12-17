import type { BlobAdapter } from "./blob";
import type { RedisAdapter } from "./redis";
import type { NeonAdapter } from "./neon";
import type { R2Adapter } from "./r2";
import type { AIGatewayAdapter } from "./ai-gateway";
import type {
  BlobStoreAdapter,
  CacheStoreAdapter,
  RelationalStoreAdapter,
} from "./store-contracts";
/**
 * Plane-1 bindings for a service worker or Node runtime.
 * `neon` / `redis` / `r2` implement {@link RelationalStoreAdapter},
 * {@link CacheStoreAdapter}, and {@link BlobStoreAdapter} respectively (ADR-2026-10-07-01).
 */
export interface ServiceAdapters {
  neon: NeonAdapter;
  blob: BlobAdapter;
  redis: RedisAdapter;
  r2: R2Adapter;
  aiGateway: AIGatewayAdapter;
}

/** Canonical plane-1 names for new wiring (alias fields on {@link ServiceAdapters}). */
export type InfrastructureStoreBindings = {
  relational: RelationalStoreAdapter;
  cache: CacheStoreAdapter;
  blobStore: BlobStoreAdapter;
};

export function asInfrastructureStoreBindings(adapters: ServiceAdapters): InfrastructureStoreBindings {
  return {
    relational: adapters.neon,
    cache: adapters.redis,
    blobStore: adapters.r2,
  };
}

export type CapabilityStatus = {
  configured: boolean;
  healthy: boolean;
  reason?: string;
};

export type CapabilityStatusResponse = {
  neon: CapabilityStatus;
  blob: CapabilityStatus;
  redis: CapabilityStatus;
  r2: CapabilityStatus;
  aiGateway: CapabilityStatus;
};
