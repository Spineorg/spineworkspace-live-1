/**
 * Provider registry — maps YAML `adapter` / `provider` ids to implementation factories.
 * Orchestration code resolves semantic slots via `resolve(cfg)` then looks up adapters here.
 * Vendor names belong in YAML values and in `packages/adapters/*`, not in business logic.
 */

export type ProviderAdapterFactory<T = unknown> = () => T;

const registry = new Map<string, ProviderAdapterFactory>();

export function registerProviderAdapter(adapterId: string, factory: ProviderAdapterFactory): void {
  if (!adapterId.trim()) {
    throw new Error("registerProviderAdapter: adapterId required");
  }
  registry.set(adapterId.trim(), factory);
}

export function getProviderAdapter<T = unknown>(adapterId: string): ProviderAdapterFactory<T> | undefined {
  return registry.get(adapterId.trim()) as ProviderAdapterFactory<T> | undefined;
}

export function requireProviderAdapter<T = unknown>(adapterId: string): ProviderAdapterFactory<T> {
  const factory = getProviderAdapter<T>(adapterId);
  if (!factory) {
    throw new Error(`No provider adapter registered for id "${adapterId}"`);
  }
  return factory;
}
