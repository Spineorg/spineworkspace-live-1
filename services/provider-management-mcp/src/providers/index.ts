/**
 * Provider Management MCP — provider registry.
 *
 * Maps provider ids to their adapters. Add a new provider by implementing
 * the ProviderAdapter interface and registering it here.
 */

import type { ProviderAdapter } from "../provider-adapter";
import type { ProviderSchema } from "../provider-schema";

const adapters = new Map<string, ProviderAdapter>();

export function registerProvider(adapter: ProviderAdapter): void {
  adapters.set(adapter.id, adapter);
}

export function getProvider(id: string): ProviderAdapter {
  const a = adapters.get(id);
  if (!a) throw new Error(`Unknown provider: ${id}. Available: ${listProviderIds().join(", ")}`);
  return a;
}

export function listProviderIds(): string[] {
  return Array.from(adapters.keys());
}

export function listProviders(): ProviderAdapter[] {
  return Array.from(adapters.values());
}

export function registerProviderSchema(providerId: string, schema: ProviderSchema): void {
  const key = `${providerId}__${schema.entity}`;
  schemaRegistry.set(key, schema);
}

export function getRegisteredSchemas(): Map<string, ProviderSchema> {
  return new Map(schemaRegistry);
}

export function registerProviderSchemas(providerId: string, schemas: ProviderSchema[]): void {
  for (const schema of schemas) {
    registerProviderSchema(providerId, schema);
  }
}

const schemaRegistry = new Map<string, ProviderSchema>();
