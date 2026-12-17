/**
 * Provider Management MCP — /providers/* tools.
 *
 * Discover registered providers and their health status.
 */

import type { ProviderAdapter } from "../provider-adapter";

export async function handleProvidersList(adapters: ProviderAdapter[]) {
  const providers = await Promise.all(
    adapters.map(async (a) => ({
      id: a.id,
      name: a.name,
      health: await a.health(),
    }))
  );
  return { providers };
}

export async function handleProviderHealth(adapter: ProviderAdapter) {
  return { health: await adapter.health() };
}
