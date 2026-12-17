/**
 * Tenant/workspace schema application: validate, version, persist (ADR-2026-11-02-01).
 *
 * Only reachable through the Gateway. Tenant, workspace and actor come from
 * Gateway-verified identity, never from the request body.
 */

import {
  createInitialBaseTenantSchema,
  propagateDataAndAdaptTenantSchema,
  SchemaInvarianceViolationError,
  type DataPropagationInput,
  type TenantAdaptiveSchemaState,
} from "@spineworkspace/spine-schema";

export interface ProposedSchema {
  entityTypes: string[];
  domains: string[];
  capabilities: string[];
}

export interface SchemaValidation {
  valid: boolean;
  issues: string[];
}

export interface SchemaVersionRecord {
  schemaId: string;
  tenantId: string;
  workspaceId: string;
  version: number;
  contentHash: string;
  status: "validated";
  schema: ProposedSchema;
  adaptiveState?: TenantAdaptiveSchemaState;
  validation: SchemaValidation;
  appliedBy: string;
  createdAt: string;
}

type StoredSchema = ProposedSchema & { adaptiveState?: TenantAdaptiveSchemaState };
type SchemaScope = { tenantId: string; workspaceId: string; actorId: string };
const MAX_VERSION_ATTEMPTS = 4;

export type ApplySchemaResult =
  | { ok: true; idempotent: boolean; record: SchemaVersionRecord }
  | { ok: false; validation: SchemaValidation };

interface SchemaVersionRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  version: number;
  content_hash: string;
  status: "validated";
  schema_json: string;
  validation_json: string;
  applied_by: string;
  created_at: string;
}

const ENTITY_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_ITEMS = 200;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function checkList(
  label: string,
  value: unknown,
  pattern: RegExp,
  required: boolean,
  issues: string[]
): string[] {
  if (!isStringArray(value)) {
    issues.push(`${label} must be an array of strings`);
    return [];
  }
  if (required && value.length === 0) issues.push(`${label} must not be empty`);
  if (value.length > MAX_ITEMS) issues.push(`${label} exceeds ${MAX_ITEMS} items`);
  const seen = new Set<string>();
  for (const item of value) {
    if (!pattern.test(item)) issues.push(`${label} contains invalid key "${item}"`);
    if (seen.has(item)) issues.push(`${label} contains duplicate "${item}"`);
    seen.add(item);
  }
  return value;
}

export function validateProposedSchema(input: unknown): {
  validation: SchemaValidation;
  schema: ProposedSchema | null;
} {
  const issues: string[] = [];
  if (!input || typeof input !== "object") {
    return { validation: { valid: false, issues: ["schema must be an object"] }, schema: null };
  }
  const raw = input as Record<string, unknown>;
  const entityTypes = checkList("entityTypes", raw.entityTypes, ENTITY_TYPE_PATTERN, true, issues);
  const domains = checkList("domains", raw.domains, KEY_PATTERN, true, issues);
  const capabilities = checkList("capabilities", raw.capabilities ?? [], KEY_PATTERN, false, issues);
  if (issues.length > 0) return { validation: { valid: false, issues }, schema: null };
  return {
    validation: { valid: true, issues: [] },
    schema: {
      entityTypes: [...entityTypes].sort(),
      domains: [...domains].sort(),
      capabilities: [...capabilities].sort(),
    },
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Row id for one workspace's schema version. The id is a table-wide primary
 * key, so it is derived from the tenant and workspace as well as the content:
 * two workspaces adopting identical content each get their own version 1, and
 * neither learns that the other holds it.
 */
export async function schemaVersionId(
  tenantId: string,
  workspaceId: string,
  contentHash: string,
  version: number
): Promise<string> {
  const scoped = await sha256Hex(JSON.stringify([tenantId, workspaceId, contentHash]));
  return `sv_${scoped.slice(0, 24)}_${version}`;
}

export async function schemaContentHash(schema: ProposedSchema): Promise<string> {
  const canonical = JSON.stringify({
    capabilities: schema.capabilities,
    domains: schema.domains,
    entityTypes: schema.entityTypes,
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toRecord(row: SchemaVersionRow): SchemaVersionRecord {
  const { adaptiveState, ...schema } = JSON.parse(row.schema_json) as StoredSchema;
  return {
    schemaId: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    version: row.version,
    contentHash: row.content_hash,
    status: row.status,
    schema,
    ...(adaptiveState && { adaptiveState }),
    validation: JSON.parse(row.validation_json) as SchemaValidation,
    appliedBy: row.applied_by,
    createdAt: row.created_at,
  };
}

async function findByHash(
  db: D1Database,
  tenantId: string,
  workspaceId: string,
  contentHash: string
): Promise<SchemaVersionRow | null> {
  return db
    .prepare(
      "SELECT * FROM schema_versions WHERE tenant_id = ? AND workspace_id = ? AND content_hash = ?"
    )
    .bind(tenantId, workspaceId, contentHash)
    .first<SchemaVersionRow>();
}

export async function applySchemaVersion(
  db: D1Database,
  input: SchemaScope & { schema: unknown },
  now: () => string = () => new Date().toISOString()
): Promise<ApplySchemaResult> {
  const { validation, schema } = validateProposedSchema(input.schema);
  if (!schema) return { ok: false, validation };

  const contentHash = await schemaContentHash(schema);
  const existing = await findByHash(db, input.tenantId, input.workspaceId, contentHash);
  if (existing) return { ok: true, idempotent: true, record: toRecord(existing) };

  for (let attempt = 0; attempt < MAX_VERSION_ATTEMPTS; attempt++) {
    const current = await getCurrentSchemaVersion(db, input.tenantId, input.workspaceId);
    const timestamp = now();
    const adaptiveState = current?.adaptiveState;
    const stored = adaptiveState
      ? { ...schema, adaptiveState: { ...adaptiveState, ...schema, updatedAt: timestamp } }
      : schema;
    const result = await insertSchemaVersion(db, input, current, stored, validation, contentHash, timestamp);
    if (result) return result;
  }
  throw new Error("schema_version_conflict");
}

async function insertSchemaVersion(
  db: D1Database,
  scope: SchemaScope,
  parent: SchemaVersionRecord | null,
  schema: StoredSchema,
  validation: SchemaValidation,
  contentHash: string,
  timestamp: string,
): Promise<Extract<ApplySchemaResult, { ok: true }> | null> {
  const version = (parent?.version ?? 0) + 1;
  const row: SchemaVersionRow = {
    id: await schemaVersionId(scope.tenantId, scope.workspaceId, contentHash, version),
    tenant_id: scope.tenantId,
    workspace_id: scope.workspaceId,
    version,
    content_hash: contentHash,
    status: "validated",
    schema_json: JSON.stringify(schema),
    validation_json: JSON.stringify(validation),
    applied_by: scope.actorId,
    created_at: timestamp,
  };

  try {
    await db
      .prepare(
        `INSERT INTO schema_versions
         (id, tenant_id, workspace_id, version, content_hash, status,
          schema_json, validation_json, applied_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.id,
        row.tenant_id,
        row.workspace_id,
        row.version,
        row.content_hash,
        row.status,
        row.schema_json,
        row.validation_json,
        row.applied_by,
        row.created_at
      )
      .run();
  } catch (error) {
    const raced = await findByHash(db, scope.tenantId, scope.workspaceId, contentHash);
    if (raced) return { ok: true, idempotent: true, record: toRecord(raced) };
    // A different update won the version slot. Recompute from the winner so
    // concurrent connector extensions cannot overwrite each other.
    const current = await getCurrentSchemaVersion(db, scope.tenantId, scope.workspaceId);
    if (current && current.version >= version) return null;
    throw error;
  }
  return { ok: true, idempotent: false, record: toRecord(row) };
}

export async function getCurrentSchemaVersion(
  db: D1Database,
  tenantId: string,
  workspaceId: string
): Promise<SchemaVersionRecord | null> {
  const row = await db
    .prepare(
      "SELECT * FROM schema_versions WHERE tenant_id = ? AND workspace_id = ? AND status = 'validated' ORDER BY version DESC LIMIT 1"
    )
    .bind(tenantId, workspaceId)
    .first<SchemaVersionRow>();
  return row ? toRecord(row) : null;
}

/**
 * Canonical Phase 1 Base Spine Schema v1 proposal derived from @spineworkspace/spine-schema.
 * Identical for every newly created user or organization before data propagates.
 */
export function createBaseSpineProposal(tenantId = "base"): ProposedSchema {
  const base = createInitialBaseTenantSchema({ tenantId });
  return {
    entityTypes: [...base.entityTypes],
    domains: [...base.domains],
    capabilities: [...base.capabilities],
  };
}

/**
 * Phase 1: Ensures a tenant/workspace has the identical Base Spine Schema v1 provisioned.
 */
export async function ensureInitialBaseSchemaVersion(
  db: D1Database,
  input: SchemaScope,
  now: () => string = () => new Date().toISOString()
): Promise<ApplySchemaResult> {
  const current = await getCurrentSchemaVersion(db, input.tenantId, input.workspaceId);
  if (current) {
    return { ok: true, idempotent: true, record: current };
  }
  const { schema, validation } = validateProposedSchema(createBaseSpineProposal(input.tenantId));
  if (!schema) return { ok: false, validation };
  const contentHash = await schemaContentHash(schema);
  const result = await insertSchemaVersion(db, input, null, schema, validation, contentHash, now());
  if (result) return result;
  // Propagation may have won version 1 while bootstrap was in flight.
  const winner = await getCurrentSchemaVersion(db, input.tenantId, input.workspaceId);
  if (!winner) throw new Error("schema_version_conflict");
  return { ok: true, idempotent: true, record: winner };
}

/**
 * Phase 2: Adapts a tenant/workspace's Spine schema as data propagates from a
 * connector, webhook, MCP tool, or domain write, preserving Base Spine invariance.
 */
export async function propagateAndPersistSchemaVersion(
  db: D1Database,
  input: {
    tenantId: string;
    workspaceId: string;
    actorId: string;
    propagation: DataPropagationInput;
  },
  now: () => string = () => new Date().toISOString()
): Promise<ApplySchemaResult & { adaptiveState?: TenantAdaptiveSchemaState }> {
  for (let attempt = 0; attempt < MAX_VERSION_ATTEMPTS; attempt++) {
    const existing = await getCurrentSchemaVersion(db, input.tenantId, input.workspaceId);
    const timestamp = now();
    const baseState = createInitialBaseTenantSchema({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      now: existing?.createdAt ?? timestamp,
    });
    const currentState: TenantAdaptiveSchemaState = existing?.adaptiveState ?? (existing
      ? {
          ...baseState,
          entityTypes: [...new Set([...baseState.entityTypes, ...existing.schema.entityTypes])],
          domains: [...new Set([...baseState.domains, ...existing.schema.domains])],
          capabilities: [...new Set([...baseState.capabilities, ...existing.schema.capabilities])],
          schemaVersion: `1.0.${existing.version - 1}`,
          adaptationStage: existing.version > 1 ? "adapted" : "base_v1",
          adaptationCount: existing.version - 1,
          updatedAt: existing.createdAt,
        }
      : baseState);

    let adaptiveState: TenantAdaptiveSchemaState;
    try {
      adaptiveState = propagateDataAndAdaptTenantSchema(currentState, {
        ...input.propagation,
        propagatedAt: input.propagation.propagatedAt ?? timestamp,
      });
    } catch (error) {
      if (!(error instanceof SchemaInvarianceViolationError)) throw error;
      return { ok: false, validation: { valid: false, issues: [error.message] } };
    }
    if (existing && adaptiveState === currentState) {
      return { ok: true, idempotent: true, record: existing, adaptiveState };
    }

    const { validation, schema } = validateProposedSchema(adaptiveState);
    if (!schema) return { ok: false, validation };
    const stored = { ...schema, adaptiveState };
    // Bind an adaptive revision to its parent. A reviewed change back to
    // earlier metadata is still a new version, not a replay of a stale row.
    const contentHash = await sha256Hex(JSON.stringify([existing?.contentHash ?? null, stored]));
    const result = await insertSchemaVersion(db, input, existing, stored, validation, contentHash, timestamp);
    if (result) return { ...result, adaptiveState: result.record.adaptiveState };
  }
  throw new Error("schema_version_conflict");
}

/** Constant-time comparison for the Gateway → schema-ai internal token. */
export function internalTokenMatches(expected: string | undefined, provided: string | null): boolean {
  if (!expected || !provided) return false;
  const a = new TextEncoder().encode(expected);
  const b = new TextEncoder().encode(provided);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
