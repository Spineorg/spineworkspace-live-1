/**
 * Schema AI Registry
 *
 * Persists normalized schemas to D1 and exposes query APIs
 * for the Capability Registry and Adaptive Spine.
 */

import type {
  NormalizedEntityType,
  NormalizedCapability,
  NormalizedSchemaResult,
} from "./types.js";

export interface SchemaRegistryEntry {
  id: string;
  tenant_id: string;
  connector_id: string;
  entity_type: string;
  source_name: string;
  category: string;
  fields_json: string;
  primary_key_json: string;
  relationships_json: string;
  capabilities_json: string;
  confidence: number;
  created_at: string;
  updated_at: string;
}

export async function registerSchema(
  db: D1Database,
  result: NormalizedSchemaResult
): Promise<{ registered: number; skipped: number }> {
  let registered = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  for (const entity of result.entityTypes) {
    const id = `${result.tenantId}:${result.connectorId}:${entity.sourceName}`.toLowerCase();
    const existing = await db
      .prepare("SELECT id, confidence FROM schema_registry WHERE id = ?")
      .bind(id)
      .first<{ id: string; confidence: number }>();
    if (existing && existing.confidence >= entity.confidence) {
      skipped++;
      continue;
    }

    const capabilities = result.capabilities.filter((c) => c.targetType === entity.name);
    await db
      .prepare(
        `INSERT OR REPLACE INTO schema_registry
       (id, tenant_id, connector_id, entity_type, source_name, category,
        fields_json, primary_key_json, relationships_json, capabilities_json,
        confidence, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        result.tenantId,
        result.connectorId,
        entity.name,
        entity.sourceName,
        entity.category,
        JSON.stringify(entity.fields),
        JSON.stringify(entity.primaryKey),
        JSON.stringify(entity.relationships),
        JSON.stringify(capabilities),
        entity.confidence,
        now,
        now
      )
      .run();
    registered++;
  }
  return { registered, skipped };
}

export async function getRegisteredSchemas(
  db: D1Database,
  tenantId: string,
  connectorId?: string
): Promise<NormalizedEntityType[]> {
  let query = "SELECT * FROM schema_registry WHERE tenant_id = ?";
  const params: unknown[] = [tenantId];
  if (connectorId) {
    query += " AND connector_id = ?";
    params.push(connectorId);
  }
  const { results } = await db
    .prepare(query)
    .bind(...params)
    .all<SchemaRegistryEntry>();
  return (results || []).map((row) => ({
    name: row.entity_type,
    sourceName: row.source_name,
    category: row.category as NormalizedEntityType["category"],
    fields: JSON.parse(row.fields_json),
    primaryKey: JSON.parse(row.primary_key_json),
    relationships: JSON.parse(row.relationships_json),
    confidence: row.confidence,
  }));
}

export async function getRegisteredCapabilities(
  db: D1Database,
  tenantId: string,
  connectorId?: string
): Promise<NormalizedCapability[]> {
  let query = "SELECT capabilities_json FROM schema_registry WHERE tenant_id = ?";
  const params: unknown[] = [tenantId];
  if (connectorId) {
    query += " AND connector_id = ?";
    params.push(connectorId);
  }
  const { results } = await db
    .prepare(query)
    .bind(...params)
    .all<{ capabilities_json: string }>();
  const all: NormalizedCapability[] = [];
  for (const row of results || []) {
    try {
      const caps = JSON.parse(row.capabilities_json);
      if (Array.isArray(caps)) all.push(...caps);
    } catch {
      /* skip */
    }
  }
  return all;
}

export async function getLastSnapshot(
  db: D1Database,
  tenantId: string,
  connectorId: string
): Promise<NormalizedEntityType[] | null> {
  const { results } = await db
    .prepare("SELECT * FROM schema_registry WHERE tenant_id = ? AND connector_id = ?")
    .bind(tenantId, connectorId)
    .all<SchemaRegistryEntry>();
  if (!results || results.length === 0) return null;
  return results.map((row) => ({
    name: row.entity_type,
    sourceName: row.source_name,
    category: row.category as NormalizedEntityType["category"],
    fields: JSON.parse(row.fields_json),
    primaryKey: JSON.parse(row.primary_key_json),
    relationships: JSON.parse(row.relationships_json),
    confidence: row.confidence,
  }));
}

export const SCHEMA_REGISTRY_DDL = `
CREATE TABLE IF NOT EXISTS schema_registry (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  connector_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  source_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'core',
  fields_json TEXT NOT NULL DEFAULT '[]',
  primary_key_json TEXT NOT NULL DEFAULT '["id"]',
  relationships_json TEXT NOT NULL DEFAULT '[]',
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.5,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_schema_registry_tenant ON schema_registry(tenant_id);
CREATE INDEX IF NOT EXISTS idx_schema_registry_connector ON schema_registry(connector_id);
CREATE INDEX IF NOT EXISTS idx_schema_registry_entity ON schema_registry(entity_type);
`;
