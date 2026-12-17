/**
 * Tenant/workspace schema application: validate, version, persist (ADR-2026-11-02-01).
 *
 * Only reachable through the Gateway. Tenant, workspace and actor come from
 * Gateway-verified identity, never from the request body.
 */

import {
  createInitialBaseTenantSchema,
  propagateDataAndAdaptTenantSchema,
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
  validation: SchemaValidation;
  appliedBy: string;
  createdAt: string;
}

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
  return {
    schemaId: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    version: row.version,
    contentHash: row.content_hash,
    status: row.status,
    schema: JSON.parse(row.schema_json) as ProposedSchema,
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
  input: { tenantId: string; workspaceId: string; actorId: string; schema: unknown },
  now: () => string = () => new Date().toISOString()
): Promise<ApplySchemaResult> {
  const { validation, schema } = validateProposedSchema(input.schema);
  if (!schema) return { ok: false, validation };

  const contentHash = await schemaContentHash(schema);
  const existing = await findByHash(db, input.tenantId, input.workspaceId, contentHash);
  if (existing) return { ok: true, idempotent: true, record: toRecord(existing) };

  const latest = await db
    .prepare(
      "SELECT MAX(version) AS max_version FROM schema_versions WHERE tenant_id = ? AND workspace_id = ?"
    )
    .bind(input.tenantId, input.workspaceId)
    .first<{ max_version: number | null }>();
  const version = (latest?.max_version ?? 0) + 1;
  const row: SchemaVersionRow = {
    id: await schemaVersionId(input.tenantId, input.workspaceId, contentHash, version),
    tenant_id: input.tenantId,
    workspace_id: input.workspaceId,
    version,
    content_hash: contentHash,
    status: "validated",
    schema_json: JSON.stringify(schema),
    validation_json: JSON.stringify(validation),
    applied_by: input.actorId,
    created_at: now(),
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
    // A concurrent retry with the same content won the insert; return its row.
    const raced = await findByHash(db, input.tenantId, input.workspaceId, contentHash);
    if (raced) return { ok: true, idempotent: true, record: toRecord(raced) };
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
  input: { tenantId: string; workspaceId: string; actorId: string },
  now: () => string = () => new Date().toISOString()
): Promise<ApplySchemaResult> {
  const current = await getCurrentSchemaVersion(db, input.tenantId, input.workspaceId);
  if (current) {
    return { ok: true, idempotent: true, record: current };
  }
  return applySchemaVersion(
    db,
    {
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      schema: createBaseSpineProposal(input.tenantId),
    },
    now
  );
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
  const existing = await getCurrentSchemaVersion(db, input.tenantId, input.workspaceId);
  const timestamp = now();
  const baseState = createInitialBaseTenantSchema({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    now: existing?.createdAt ?? timestamp,
  });

  const currentState: TenantAdaptiveSchemaState = existing
    ? {
        ...baseState,
        schemaVersion: `1.0.${Math.max(0, existing.version - 1)}`,
        adaptationStage: existing.version > 1 ? "adapted" : "base_v1",
        adaptationCount: Math.max(0, existing.version - 1),
        entityTypes: [...existing.schema.entityTypes],
        domains: [...existing.schema.domains],
        capabilities: [...existing.schema.capabilities],
        updatedAt: existing.createdAt,
      }
    : baseState;

  const adapted = propagateDataAndAdaptTenantSchema(currentState, {
    ...input.propagation,
    propagatedAt: input.propagation.propagatedAt ?? timestamp,
  });

  const persisted = await applySchemaVersion(
    db,
    {
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      schema: {
        entityTypes: adapted.entityTypes,
        domains: adapted.domains,
        capabilities: adapted.capabilities,
      },
    },
    now
  );

  if (!persisted.ok) return persisted;
  return { ...persisted, adaptiveState: adapted };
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
