/**
 * Integration Management MCP — Schema Intelligence.
 *
 * Handles schema discovery, normalization, and mapping.
 * Transforms provider-specific schemas into canonical forms
 * that SpineWorkspace can reason about uniformly.
 */

import type { ConnectorSchema } from "./types";

export class SchemaManager {
  /** schemaId → ConnectorSchema */
  private schemas = new Map<string, ConnectorSchema>();

  /**
   * Register a raw schema from a connector.
   */
  register(
    connectorId: string,
    entityType: string,
    rawSchema: Record<string, unknown>,
    tenantId: string
  ): ConnectorSchema {
    const id = `schm_${connectorId}_${entityType}_${Date.now()}`;
    const schema: ConnectorSchema = {
      id,
      connectorId,
      entityType,
      rawSchema,
      canonicalSchema: {}, // Normalized later
      fieldMapping: {}, // Mapped later
      version: "1.0.0",
      tenantId,
      discoveredAt: new Date().toISOString(),
      normalizedAt: null,
    };

    this.schemas.set(id, schema);
    return schema;
  }

  /**
   * Normalize a raw schema to canonical form.
   * Maps common fields to a standard vocabulary.
   */
  normalize(schemaId: string): ConnectorSchema {
    const schema = this.get(schemaId);
    const canonical = normalizeSchema(schema.rawSchema, schema.entityType);
    const mapping = computeFieldMapping(schema.rawSchema, canonical);
    schema.canonicalSchema = canonical;
    schema.fieldMapping = mapping;
    schema.normalizedAt = new Date().toISOString();
    schema.version = bumpVersion(schema.version);

    return schema;
  }

  /**
   * Get a schema by ID.
   */
  get(schemaId: string): ConnectorSchema {
    const schema = this.schemas.get(schemaId);
    if (!schema) {
      throw new Error(`Schema not found: ${schemaId}`);
    }
    return schema;
  }

  /**
   * List schemas, optionally filtered.
   */
  list(tenantId?: string, connectorId?: string, entityType?: string): ConnectorSchema[] {
    let result = Array.from(this.schemas.values());

    if (tenantId) {
      result = result.filter((s) => s.tenantId === tenantId);
    }
    if (connectorId) {
      result = result.filter((s) => s.connectorId === connectorId);
    }
    if (entityType) {
      result = result.filter((s) => s.entityType === entityType);
    }

    return result.sort(
      (a, b) => new Date(b.discoveredAt).getTime() - new Date(a.discoveredAt).getTime()
    );
  }

  /**
   * Get the latest schema for a connector + entity type.
   */
  latest(connectorId: string, entityType: string): ConnectorSchema | null {
    const schemas = this.list(undefined, connectorId, entityType);
    return schemas.length > 0 ? schemas[0] : null;
  }

  /**
   * Get all entity types across all schemas.
   */
  entityTypes(tenantId?: string): string[] {
    const types = new Set<string>();
    for (const schema of this.list(tenantId)) {
      types.add(schema.entityType);
    }
    return Array.from(types).sort();
  }

  /**
   * Compare two schemas and return differences.
   */
  diff(
    oldSchemaId: string,
    newSchemaId: string
  ): {
    addedFields: string[];
    removedFields: string[];
    changedTypes: string[];
  } {
    const oldSchema = this.get(oldSchemaId);
    const newSchema = this.get(newSchemaId);

    const oldFields = new Set(Object.keys(oldSchema.canonicalSchema));
    const newFields = new Set(Object.keys(newSchema.canonicalSchema));

    const added = Array.from(newFields).filter((f) => !oldFields.has(f));
    const removed = Array.from(oldFields).filter((f) => !newFields.has(f));

    const changed: string[] = [];
    for (const field of oldFields) {
      if (newFields.has(field)) {
        const oldType = (oldSchema.canonicalSchema[field] as any)?.type;
        const newType = (newSchema.canonicalSchema[field] as any)?.type;
        if (oldType !== newType) {
          changed.push(field);
        }
      }
    }

    return {
      addedFields: added,
      removedFields: removed,
      changedTypes: changed,
    };
  }
}

// ─── Normalization Helpers ───────────────────────────────────────────────────

/**
 * Canonical field vocabulary — maps provider-specific names to standard names.
 */
const FIELD_VOCABULARY: Record<string, string> = {
  id: "id",
  _id: "id",
  identifier: "id",
  name: "name",
  title: "name",
  description: "description",
  summary: "description",
  body: "content",
  text: "content",
  content: "content",
  html: "content",
  created_at: "createdAt",
  createdAt: "createdAt",
  created: "createdAt",
  updated_at: "updatedAt",
  updatedAt: "updatedAt",
  modified_at: "updatedAt",
  updated: "updatedAt",
  status: "status",
  state: "status",
  type: "type",
  kind: "type",
  category: "category",
  tags: "tags",
  labels: "tags",
  owner: "owner",
  user: "owner",
  author: "owner",
  assignee: "assignee",
  assignees: "assignees",
  email: "email",
  phone: "phone",
  url: "url",
  link: "url",
  html_url: "url",
  avatar_url: "avatarUrl",
  image: "imageUrl",
  company: "company",
  organization: "organization",
  org: "organization",
  tenant_id: "tenantId",
  tenantId: "tenantId",
};

/**
 * Normalize a raw provider schema to canonical form.
 */
function normalizeSchema(
  rawSchema: Record<string, unknown>,
  entityType: string
): Record<string, unknown> {
  const properties = (rawSchema as any)?.properties || {};
  const canonical: Record<string, unknown> = {};

  for (const [rawName, definition] of Object.entries(properties)) {
    const canonicalName = FIELD_VOCABULARY[rawName] || rawName;
    canonical[canonicalName] = {
      type: inferType(definition),
      source: rawName,
      required: ((rawSchema as any)?.required || []).includes(rawName),
    };
  }

  // Add entity type metadata
  canonical._entityType = { type: "string", value: entityType };

  return canonical;
}

/**
 * Compute field mapping from raw to canonical.
 */
function computeFieldMapping(
  rawSchema: Record<string, unknown>,
  _canonical: Record<string, unknown>
): Record<string, string> {
  const properties = (rawSchema as any)?.properties || {};
  const mapping: Record<string, string> = {};

  for (const rawName of Object.keys(properties)) {
    const canonicalName = FIELD_VOCABULARY[rawName] || rawName;
    if (rawName !== canonicalName) {
      mapping[rawName] = canonicalName;
    }
  }

  return mapping;
}

/**
 * Infer a JSON Schema type from a raw field definition.
 */
function inferType(definition: unknown): string {
  if (!definition || typeof definition !== "object") return "unknown";
  const def = definition as Record<string, unknown>;

  if (
    def.type === "string" ||
    def.type === "integer" ||
    def.type === "number" ||
    def.type === "boolean"
  ) {
    return def.type as string;
  }
  if (def.type === "array") return "array";
  if (def.type === "object") return "object";
  if (def.enum) return "enum";

  return "unknown";
}

/**
 * Bump a semver patch version.
 */
function bumpVersion(version: string): string {
  const parts = version.split(".");
  const patch = parseInt(parts[2] || "0", 10) + 1;
  return `${parts[0]}.${parts[1]}.${patch}`;
}
