/**
 * Cached models.dev catalogue access.
 *
 * `fetchModelsDevCatalog` in `intelligence/route-inventory` performs the actual
 * retrieval and reports failure honestly. This module only adds a TTL cache so a
 * ~6 MB catalogue is not re-fetched on every run, and keeps the failure shape
 * identical: `null` means "catalogue unavailable", never "empty catalogue".
 *
 * models.dev is metadata only. A catalogue entry is not a connected route and
 * never establishes execution authority.
 */

import { fetchModelsDevCatalog, MODELS_DEV_API_URL } from "../intelligence/route-inventory";
import type { ModelsDevCatalog } from "./models-dev-catalog";

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

export interface ModelsDevCatalogSnapshot {
  source: "models.dev";
  url: string;
  fetchedAt: string;
  providerCount: number;
  modelCount: number;
  catalog: ModelsDevCatalog;
}

export interface LoadModelsDevCatalogOptions {
  url?: string;
  ttlMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface CatalogCacheEntry {
  snapshot: ModelsDevCatalogSnapshot;
  expiresAt: number;
}

const cacheHost = globalThis as unknown as {
  __iwModelsDevCatalogCache?: Map<string, CatalogCacheEntry>;
};

function cache(): Map<string, CatalogCacheEntry> {
  if (!cacheHost.__iwModelsDevCatalogCache) cacheHost.__iwModelsDevCatalogCache = new Map();
  return cacheHost.__iwModelsDevCatalogCache;
}

export function clearModelsDevCatalogCache(): void {
  cache().clear();
}

function countModels(catalog: ModelsDevCatalog): number {
  return Object.values(catalog).reduce((total, provider) => total + Object.keys(provider.models ?? {}).length, 0);
}

export async function loadModelsDevCatalog(
  options: LoadModelsDevCatalogOptions = {}
): Promise<ModelsDevCatalogSnapshot | null> {
  const url = options.url ?? MODELS_DEV_API_URL;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? Date.now;

  const cached = cache().get(url);
  if (cached && cached.expiresAt > now()) return cached.snapshot;

  const result = await fetchModelsDevCatalog(options.fetchImpl ?? globalThis.fetch, url);
  if (!result.ok) return null;

  const snapshot: ModelsDevCatalogSnapshot = {
    source: "models.dev",
    url,
    fetchedAt: result.fetchedAt,
    providerCount: Object.keys(result.catalog).length,
    modelCount: countModels(result.catalog),
    catalog: result.catalog,
  };

  cache().set(url, { snapshot, expiresAt: now() + ttlMs });
  return snapshot;
}
