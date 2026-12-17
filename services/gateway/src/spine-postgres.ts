/**
 * Spine Postgres access over Cloudflare Hyperdrive.
 *
 * CANONICAL_SPINE_WRITER — governed Neon writes for spine_entities / spine_timeline
 * (R13 file-level declaration; see scripts/validate/check-architecture-boundaries.mjs).
 *
 * Hyperdrive pools connections to the Neon Business Context Spine and exposes
 * a TCP Postgres connection string; it cannot be used with the Neon HTTP
 * driver, so this module uses node-postgres (`pg`, nodejs_compat).
 *
 * The Gateway injects `createHyperdriveSpineEntityReader` into the Projection
 * Engine env as SPINE_ENTITY_READER, keeping the projection-engine package
 * transport-independent (no DB driver dependency in the shared package).
 *
 * Every query is tenant-scoped (R20).
 */

import { Client } from "pg";

export interface HyperdriveLike {
  connectionString: string;
}

export interface SpineEntityRow {
  id: string;
  tenant_id: string;
  entity_type: string;
  canonical_id: string | null;
  version: number | null;
  name: string | null;
  status: string | null;
  payload: unknown;
  source_connector: string | null;
  source_record_id: string | null;
  evidence_refs: unknown;
  created_at: unknown;
  updated_at: unknown;
  canonical_fields: unknown;
}

export interface SpineEntityReadRequest {
  tenantId: string;
  entityTypes: readonly string[];
  limit: number;
}

export type SpineEntityReader = (request: SpineEntityReadRequest) => Promise<SpineEntityRow[]>;

/**
 * Bounds for one Spine round trip. Hyperdrive pools the upstream Neon
 * connections, so each Worker request opens its own short-lived `pg` client.
 * A stalled socket must surface as a thrown error the caller can degrade on,
 * never as a pending promise the Workers runtime cancels as "code had hung".
 */
export const SPINE_PG_TIMEOUTS = {
  connectMs: 5_000,
  queryMs: 8_000,
  endMs: 1_000,
} as const;

export class SpinePgTimeoutError extends Error {
  constructor(readonly phase: "connect" | "query") {
    super(`spine_pg_${phase}_timeout`);
    this.name = "SpinePgTimeoutError";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * Run `run` on a fresh, request-scoped `pg` client and always close it.
 *
 * Never cache a connected client at module scope: a Workers socket belongs to
 * the request that opened it, and awaiting it from a later request hangs until
 * the runtime cancels that request ("Worker threw exception", HTTP 500 HTML).
 * Hyperdrive already provides the connection pool.
 */
async function withClient<T>(hyperdrive: HyperdriveLike, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    connectionString: hyperdrive.connectionString,
    connectionTimeoutMillis: SPINE_PG_TIMEOUTS.connectMs,
    query_timeout: SPINE_PG_TIMEOUTS.queryMs,
  });
  try {
    await withTimeout(client.connect(), SPINE_PG_TIMEOUTS.connectMs, () => new SpinePgTimeoutError("connect"));
    return await withTimeout(run(client), SPINE_PG_TIMEOUTS.queryMs, () => new SpinePgTimeoutError("query"));
  } finally {
    await withTimeout(client.end(), SPINE_PG_TIMEOUTS.endMs, () => new Error("spine_pg_end_timeout")).catch(
      () => undefined
    );
  }
}

export function createHyperdriveSpineEntityReader(hyperdrive: HyperdriveLike): SpineEntityReader {
  return async ({ tenantId, entityTypes, limit }) => {
    if (!tenantId) return [];
    const boundedLimit = Math.max(1, Math.min(Math.floor(limit) || 100, 500));
    return withClient(hyperdrive, async (client) => {
      // entity_type casing is not uniform across writers (Neon canonical rows
      // use "Account"/"Work"; department maps use "account"/"task"), so match
      // case-insensitively against the lower-cased requested set.
      const requested = [...new Set(entityTypes.map((t) => t.toLowerCase()))];
      const result = await client.query<SpineEntityRow>(
        `SELECT id, tenant_id, entity_type, canonical_id, version, name, status,
                payload, source_connector, source_record_id, evidence_refs,
                created_at, updated_at, canonical_fields
           FROM spine_entities
          WHERE tenant_id = $1 AND lower(entity_type) = ANY($2::text[])
          ORDER BY updated_at DESC
          LIMIT $3`,
        [tenantId, requested, boundedLimit]
      );
      return result.rows;
    });
  };
}

// ─── Canonical KPI records (Projection Engine seam) ─────────────────────────
// Injected as `getCanonicalKpiRecords` so Business Context KPIs in composed
// projections come from the canonical plane (spine.kpi_records) instead of
// template definitions. Same governance as the Spine service reader: active,
// tenant-visible, internal/public only, bounded to the projection's domain.

/** Projection department → canonical KPI domains it may surface. */
const DEPARTMENT_KPI_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  CUSTOMER_SUCCESS: ["customersuccess"],
  ACCOUNT_SUCCESS: ["customersuccess"],
  TECHNICAL_ACCOUNT_SUCCESS: ["customersuccess"],
  SALES: ["sales"],
  REVOPS: ["revops"],
  MARKETING: ["marketing"],
  FINANCE: ["finance"],
  SUPPORT: ["support"],
  PRODUCT_ENGINEERING: ["product", "engineering"],
  BIZOPS: ["operations"],
  HUMAN_RESOURCES: ["people"],
  LEGAL: ["legal"],
};

export function kpiDomainsForDepartment(department: string | null | undefined): string[] {
  if (!department) return [];
  const key = department.trim().toUpperCase().replace(/-/g, "_");
  return Object.hasOwn(DEPARTMENT_KPI_DOMAINS, key) ? [...DEPARTMENT_KPI_DOMAINS[key]] : [];
}

export interface CanonicalKpiRecordRequest {
  tenant_id: string;
  department: string;
}

export interface CanonicalKpiRecord {
  kpi_id: string;
  tenant_id: string;
  metric_name: string;
  metric_key: string;
  value: number;
  target_value?: number;
  unit?: string;
  trend?: string;
  direction?: string;
  entity_type?: string;
  entity_id?: string;
  last_calculated_at?: string;
  created_at?: string;
  updated_at?: string;
}

function isoOrUndefined(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function finiteOrUndefined(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export async function readCanonicalKpiRecords(
  exec: PgExecutor,
  request: CanonicalKpiRecordRequest
): Promise<CanonicalKpiRecord[]> {
  const domains = kpiDomainsForDepartment(request.department);
  // No tenant or no mapped domain: nothing is authorized, nothing is read.
  if (!request.tenant_id || domains.length === 0) return [];
  const result = await exec<Record<string, unknown>>(
    `SELECT kpi_id, tenant_id, metric_name, metric_key, value, target_value, unit,
            trend, direction, entity_type, entity_id, last_calculated_at,
            created_at, updated_at
       FROM spine.kpi_records
      WHERE tenant_id = $1
        AND status_lifecycle = 'active'
        AND LOWER(domain) = ANY($2::text[])
        AND COALESCE(visibility_scope, 'tenant') = 'tenant'
        AND COALESCE(classification, 'internal') IN ('internal', 'public')
      ORDER BY updated_at DESC
      LIMIT 50`,
    [request.tenant_id, domains]
  );
  const records: CanonicalKpiRecord[] = [];
  for (const row of result.rows) {
    const value = finiteOrUndefined(row.value);
    if (value === undefined || typeof row.kpi_id !== "string" || typeof row.metric_key !== "string") continue;
    // Defence in depth: never surface a row outside the requested tenant.
    if (row.tenant_id !== request.tenant_id) continue;
    records.push({
      kpi_id: row.kpi_id,
      tenant_id: request.tenant_id,
      metric_name: typeof row.metric_name === "string" ? row.metric_name : row.metric_key,
      metric_key: row.metric_key,
      value,
      target_value: finiteOrUndefined(row.target_value),
      unit: typeof row.unit === "string" ? row.unit : undefined,
      trend: typeof row.trend === "string" ? row.trend : undefined,
      direction: typeof row.direction === "string" ? row.direction : undefined,
      entity_type: typeof row.entity_type === "string" ? row.entity_type : undefined,
      entity_id: typeof row.entity_id === "string" ? row.entity_id : undefined,
      last_calculated_at: isoOrUndefined(row.last_calculated_at),
      created_at: isoOrUndefined(row.created_at),
      updated_at: isoOrUndefined(row.updated_at),
    });
  }
  return records;
}

export function createHyperdriveKpiRecordReader(
  hyperdrive: HyperdriveLike
): (request: CanonicalKpiRecordRequest) => Promise<CanonicalKpiRecord[]> {
  return (request) => {
    if (!request?.tenant_id || kpiDomainsForDepartment(request.department).length === 0) {
      return Promise.resolve([]);
    }
    return withClient(hyperdrive, (client) =>
      readCanonicalKpiRecords(async <T = Record<string, unknown>>(text: string, params?: unknown[]) => {
        const result = await client.query(text, params);
        return { rows: result.rows as T[] };
      }, request)
    );
  };
}

// ─── Canonical entity writer ────────────────────────────────────────────────
// CANONICAL_SPINE_WRITER: this module implements the governed Neon write
// contract for the Business Context Spine entity planes (see R13 in
// scripts/validate/check-architecture-boundaries.mjs — file-level declaration).
// CANONICAL WRITE: governed mutations of the Business Context Spine entity
// planes (spine_entities, spine_timeline) land here — Neon via Hyperdrive —
// never D1-only. D1 carries EDGE_PROJECTION_WRITE serving copies only.
// The bitemporal contract mirrors services/pipeline canonical-writer.ts:
// close the current version (valid_until), insert the next version row,
// append a spine_timeline audit row — inside one transaction.

export interface CanonicalEntityWrite {
  /** Stable identity across planes (governed entity id, e.g. ent_work_*, ent_ev_*) */
  canonicalId: string;
  entityType: string;
  tenantId: string;
  name: string | null;
  status: string;
  /** Canonical record payload — stored in payload (text) and data (jsonb) */
  payload: Record<string, unknown>;
  /** Extracted canonical fields (name/status/domain…) — canonical_fields jsonb */
  canonicalFields?: Record<string, unknown>;
  sourceConnector: string | null;
  sourceRecordId: string | null;
  evidenceRefs: string[];
  actor: { type: string; id: string; connector: string | null };
  correlationId?: string | null;
}

export interface CanonicalWriteResult {
  id: string;
  canonicalId: string;
  version: number;
  /** true when an identical current version already existed (idempotent retry) */
  deduplicated: boolean;
}

/** Minimal pg executor so the contract is testable without a socket. */
export type PgExecutor = <T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
) => Promise<{ rows: T[] }>;

export async function writeCanonicalEntity(
  exec: PgExecutor,
  write: CanonicalEntityWrite
): Promise<CanonicalWriteResult> {
  if (!write.tenantId) throw new Error("canonical_write_tenant_required");
  const now = Math.floor(Date.now() / 1000);
  const payloadJson = JSON.stringify(write.payload);
  const canonicalFieldsJson = JSON.stringify(write.canonicalFields ?? {});
  const evidenceRefsJson = JSON.stringify(write.evidenceRefs ?? []);

  await exec("BEGIN");
  try {
    const existing = await exec<{ id: string; version: number; payload: string | null }>(
      `SELECT id, version, payload FROM spine_entities
        WHERE canonical_id = $1 AND tenant_id = $2 AND valid_until IS NULL
        LIMIT 1`,
      [write.canonicalId, write.tenantId]
    );

    const current = existing.rows[0];
    if (current && current.payload === payloadJson) {
      await exec("COMMIT");
      return {
        id: current.id,
        canonicalId: write.canonicalId,
        version: current.version,
        deduplicated: true,
      };
    }

    if (current) {
      await exec(
        `UPDATE spine_entities SET valid_until = $1, updated_at = $1 WHERE id = $2`,
        [now, current.id]
      );
    }
    const version = (current?.version ?? 0) + 1;

    const inserted = await exec<{ id: string }>(
      `INSERT INTO spine_entities (
         id, canonical_id, entity_type, tenant_id, version,
         name, status, schema_version,
         payload, canonical_fields, data,
         source_connector, source_record_id, evidence_refs,
         valid_from, valid_until, created_at, updated_at
       ) VALUES (
         uuid_generate_v4(), $1, $2, $3, $4,
         $5, $6, '6.1',
         $7, $8::jsonb, $9::jsonb,
         $10, $11, $12,
         $13, NULL, $13, $13
       ) RETURNING id`,
      [
        write.canonicalId,
        write.entityType,
        write.tenantId,
        version,
        write.name,
        write.status,
        payloadJson,
        canonicalFieldsJson,
        payloadJson,
        write.sourceConnector,
        write.sourceRecordId,
        evidenceRefsJson,
        now,
      ]
    );

    await exec(
      `INSERT INTO spine_timeline (
         id, tenant_id, entity_canonical_id, entity_type, entity_version,
         event_type, operation, actor_type, actor_id, actor_connector,
         evidence_refs, correlation_id, payload, timestamp
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7, $8, $9, $10,
         $11, $12, $13, $14
       )`,
      [
        crypto.randomUUID(),
        write.tenantId,
        write.canonicalId,
        write.entityType,
        version,
        current ? "updated" : "created",
        current ? "append" : "insert",
        write.actor.type,
        write.actor.id,
        write.actor.connector,
        evidenceRefsJson,
        write.correlationId ?? null,
        payloadJson,
        now,
      ]
    );

    await exec("COMMIT");
    return {
      id: inserted.rows[0]?.id as string,
      canonicalId: write.canonicalId,
      version,
      deduplicated: false,
    };
  } catch (err) {
    await exec("ROLLBACK").catch(() => undefined);
    throw err;
  }
}

/**
 * Canonical writer bound to the Hyperdrive → Neon connection (request-scoped client).
 * Inject into governed write paths (host execution reconciliation, etc.).
 * Returns null-unusable-env semantics at call sites: no binding = fail closed.
 */
export function createCanonicalSpineWriter(
  hyperdrive: HyperdriveLike
): (write: CanonicalEntityWrite) => Promise<CanonicalWriteResult> {
  return (write) =>
    withClient(hyperdrive, async (client) =>
      writeCanonicalEntity(
        async <T = Record<string, unknown>>(text: string, params?: unknown[]) => {
          const result = await client.query(text, params);
          return { rows: result.rows as T[] };
        },
        write
      )
    );
}

export interface SpinePostgresProbe {
  healthy: boolean;
  latencyMs: number;
  serverVersion?: string;
  tenantEntityCount?: number;
  error?: string;
}

/** Live round trip through Hyperdrive → Neon, scoped to the caller's tenant. */
export async function probeSpinePostgres(
  hyperdrive: HyperdriveLike,
  tenantId: string
): Promise<SpinePostgresProbe> {
  const started = Date.now();
  try {
    return await withClient(hyperdrive, async (client) => {
      const version = await client.query<{ server_version: string }>("SHOW server_version");
      const count = await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM spine_entities WHERE tenant_id = $1",
        [tenantId]
      );
      return {
        healthy: true,
        latencyMs: Date.now() - started,
        serverVersion: version.rows[0]?.server_version,
        tenantEntityCount: count.rows[0]?.n ?? 0,
      };
    });
  } catch (err) {
    return {
      healthy: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ─── Canonical tenant registration ──────────────────────────────────────────
// Every canonical Spine row (tenant_users, work_records, kpi_records,
// continuity_runs …) FKs to platform.tenants. One Access provisions the
// tenant in the D1 edge plane; this registers the same tenant id in the
// canonical plane so the Spine stops answering `canonical_tenant:
// "unregistered"`. Generic by construction: id/slug/canonical_id are the
// tenant id, settings stay '{}', no tenant-specific configuration is written.
// Idempotent: an existing row is never mutated.

export interface CanonicalTenantRegistration {
  tenantId: string;
  /** Display name; defaults to the tenant id. Never used as authority. */
  name?: string | null;
}

export interface CanonicalTenantRegistrationResult {
  tenantId: string;
  /** true when this call inserted the row; false when it already existed */
  created: boolean;
}

export async function registerCanonicalTenant(
  exec: PgExecutor,
  registration: CanonicalTenantRegistration
): Promise<CanonicalTenantRegistrationResult> {
  const tenantId = registration.tenantId?.trim();
  if (!tenantId) throw new Error("canonical_tenant_id_required");
  const name = registration.name?.trim() || tenantId;
  const inserted = await exec<{ id: string }>(
    `INSERT INTO platform.tenants (id, canonical_id, name, slug, status)
       VALUES ($1, $1, $2, $1, 'active')
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [tenantId, name]
  );
  if (inserted.rows.length > 0) return { tenantId, created: true };
  const existing = await exec<{ id: string }>(`SELECT id FROM platform.tenants WHERE id = $1 LIMIT 1`, [tenantId]);
  // A conflict on slug/canonical_id with a *different* id is not ours to resolve.
  if (!existing.rows[0]) throw new Error("canonical_tenant_conflict");
  return { tenantId, created: false };
}

export function createCanonicalTenantRegistrar(
  hyperdrive: HyperdriveLike
): (registration: CanonicalTenantRegistration) => Promise<CanonicalTenantRegistrationResult> {
  return (registration) =>
    withClient(hyperdrive, (client) =>
      registerCanonicalTenant(async <T = Record<string, unknown>>(text: string, params?: unknown[]) => {
        const result = await client.query(text, params);
        return { rows: result.rows as T[] };
      }, registration)
    );
}
