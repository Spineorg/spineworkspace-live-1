import { genericV1DiscoveryAdapter } from "./adapters/generic-v1-adapter.ts";
import type { HostDiscoveryAdapter, HostDiscoveryAdapterRegistry } from "./host-discovery-adapter.ts";

export function createDefaultAdapterRegistry(): HostDiscoveryAdapterRegistry {
  return {
    [genericV1DiscoveryAdapter.manifestId]: genericV1DiscoveryAdapter,
  };
}

export function resolveDiscoveryAdapter(
  registry: HostDiscoveryAdapterRegistry,
  adapterRef: string,
): HostDiscoveryAdapter {
  const adapter = registry[adapterRef];
  if (!adapter) {
    throw new Error(`No HostDiscoveryAdapter registered for adapterRef=${adapterRef}`);
  }
  return adapter;
}
