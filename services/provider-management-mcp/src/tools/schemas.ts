/**
 * Provider Management MCP — schema discovery / registration tools.
 *
 * These tools expose the data contract of each provider, which is what
 * distinguishes SpineWorkspace from a generic ETL tool:
 * - providers declare their entities/capabilities up front
 * - schema contracts are normalized
 * - materializers/DDL are derived from that contract
 */

import type { ProviderAdapter } from "../provider-adapter";
import { getRegisteredSchemas, registerProviderSchema } from "../providers/index";

export async function handleSchemasList(_adapter: ProviderAdapter) {
  const registry = getRegisteredSchemas();
  const entries = Array.from(registry.entries()).map(([key, schema]) => {
    const [providerId, entity] = key.split("__");
    return { id: key, providerId, entity, fields: schema.fields };
  });

  return {
    total: entries.length,
    schemas: entries,
  };
}

export async function handleSchemasGetProvider(adapter: ProviderAdapter) {
  const registry = getRegisteredSchemas();
  const prefix = `${adapter.id}__`;
  const entries = Array.from(registry.entries())
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, schema]) => {
      const [, entity] = key.split("__");
      return { id: key, entity, fields: schema.fields };
    });

  return {
    providerId: adapter.id,
    total: entries.length,
    schemas: entries,
  };
}

export function registerProviderSchemas(
  providerId: string,
  schemas: Array<{
    entity: string;
    fields: Array<{ name: string; spineType: string; providerType: string; required: boolean }>;
  }>
) {
  for (const schema of schemas) {
    registerProviderSchema(providerId, schema);
  }
}
