/**
 * Spine Entity — Schema.
 *
 * A discovered or registered schema for a provider's entity type.
 * Tracks raw schemas, canonical forms, and field mappings.
 */

/** A canonical Schema entity. */
export interface Schema {
  /** Unique identifier (e.g. "schm_github_issue_abc123"). */
  id: string;
  /** Connector this schema belongs to. */
  connectorId: string;
  /** Provider this schema describes. */
  provider: string;
  /** Entity type this schema describes (e.g. "issue", "pull_request"). */
  entity: string;
  /** Schema version (semver). */
  version: string;
  /** Hash of the canonical schema for change detection. */
  hash: string;
  /** Canonical field mappings (raw field → canonical field). */
  canonicalMappings: Record<string, string>;
  /** Provider's raw schema (JSON Schema or OpenAPI). */
  rawSchema: Record<string, unknown>;
  /** Canonical normalized schema. */
  canonicalSchema: Record<string, unknown>;
  /** When this schema was discovered. */
  discoveredAt: string;
  /** When this schema was last normalized. */
  normalizedAt: string | null;
  /** Additional metadata. */
  metadata: Record<string, unknown>;
  /** Tenant this schema belongs to. */
  tenantId: string;
}

/** Create a new Schema with defaults. */
export function createSchema(
  overrides: Partial<Schema> & {
    id: string;
    connectorId: string;
    provider: string;
    entity: string;
    tenantId: string;
  }
): Schema {
  const now = new Date().toISOString();
  return {
    version: "1.0.0",
    hash: "",
    canonicalMappings: {},
    rawSchema: {},
    canonicalSchema: {},
    discoveredAt: now,
    normalizedAt: null,
    metadata: {},
    ...overrides,
  };
}
