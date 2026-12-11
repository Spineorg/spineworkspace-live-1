/**
 * Canonical Spine Writer
 *
 * Writes normalized records to the canonical Spine entity store.
 * This is the bridge between the pipeline's normalized records
 * and the canonical Spine ontology.
 *
 * CRITICAL BOUNDARY RULE (R8):
 *   The Pipeline writes canonical entities to NEON PostgreSQL, not D1.
 *   D1 (spineworkspace-canonical-spine) is the edge cache, NOT the canonical store.
 *   Neon PostgreSQL is the single source of truth for spine_entities,
 *   spine_relationships, and spine_timeline.
 *
 * Write path:
 *   NormalizedRecord → entity type mapping → canonical entity → Neon spine_entities
 *                                                        ↓
 *                                              Neon spine_relationships (auto-created edges)
 *                                                        ↓
 *                                              Neon spine_timeline (append-only audit)
 *                                                        ↓
 *                                              D1 edge cache (best-effort, for fast reads)
 *
 * Storage:
 *   - PRIMARY:   Neon PostgreSQL (canonical SSOT) — always written
 *   - SECONDARY: D1 edge cache (fast reads) — best-effort, non-fatal on failure
 *   - NEVER:     D1 as canonical store — this is the drift we're guarding against
 */

import {
  getTypeMapping,
  extractCanonicalFields,
  generateCanonicalId,
} from "./entity-type-map";
import type { MappingResolver } from "./mapping-resolver";
import type { ProviderObjectClass } from "@spineworkspace/spine-schema";
import { buildOutboxEventStatement, markOutboxReady } from "./promotion-outbox";
import type { SpineWriteEvent } from "../memory-promoter";
import { writeCanonicalIntakeEvent } from "./canonical-intake-event";

/**
 * Entity types `spine.entities` accepts (sql-migrations/081, widened by 104 and 106).
 * The workbench read model is `spine.current_entities`. Tool rows whose
 * canonical type is outside this set stay on `spine_entities` and the
 * twin still reads them from that operational copy.
 */
const FORTRESS_ENTITY_TYPES = new Set([
  "Organization",
  "Workspace",
  "Person",
  "Team",
  "Process",
  "Project",
  "Objective",
  "Outcome",
  "Asset",
  "Knowledge",
  "Decision",
  "Policy",
  "Capability",
  "Signal",
  "Memory",
  "Conversation",
  "Meeting",
  "Account",
  "Opportunity",
]);

const FORTRESS_STATUSES = new Set(["draft", "active", "archived", "suppressed"]);

/**
 * G-18: Classifier that maps a (provider, providerObjectName) pair to its
 * ProviderObjectClass. Supplied by the connector registry
 * (ConnectorRegistry.classifyProviderObject) so the writer no longer assumes
 * BUSINESS_ENTITY. Injected as an OPTIONAL function to keep the pipeline
 * decoupled from @spineworkspace/connectors and backward-compatible with
 * existing constructor callers.
 */
export type ProviderObjectClassifier = (
  provider: string,
  providerObjectName: string
) => ProviderObjectClass | undefined;

// ─── Types ──────────────────────────────────────────────────────────────────

export interface NormalizedRecord {
  id: string;
  tenant_id: string;
  type: string;
  data: string | Record<string, unknown>;
  source_tool?: string;
  source_id?: string;
  created_at?: string;
  updated_at?: string;
  version?: number;
  /** Per-field provenance tracking (canonical_field → source metadata) */
  field_sources?: Record<string, FieldSource>;
  workspace_hydration?: CanonicalHydrationEvidence;
}

export interface CanonicalHydrationEvidence {
  workspaceId: string;
  bindingId: string;
  bindingRevision: string;
  observedAt: string;
}

/** Field-level source metadata for provenance tracking */
export interface FieldSource {
  /** Source system / connector name */
  source_connector: string;
  /** Original field name in source system */
  source_field: string;
  /** When this field was extracted */
  extracted_at: string;
  /** Confidence in the field mapping (0-1) */
  confidence?: number;
  /** Transformations applied to the field value */
  transforms?: string[];
}

export interface CanonicalWriteResult {
  success: boolean;
  canonical_id: string;
  entity_type: string;
  version: number;
  relationships_created: number;
  neon_written: boolean;
  d1_written: boolean;
  outbox_id?: string;
  input_event_id?: string;
  input_event_replayed?: boolean;
  canonical_committed_at?: string;
  /** Independently read immutable admitted contents, for required cache handoff repair. */
  canonical_data?: Record<string, unknown>;
  canonical_hydration?: CanonicalHydrationEvidence;
  intake_receipt_verified?: boolean;
  error?: string;
  /** Machine-readable failure code (e.g. MAPPING_CONFLICT) for quarantine routing. */
  code?: string;
  /** G-18: Whether the mapping plane resolved this record */
  mapping_resolved?: boolean;
  /** G-18: Mapping version used for resolution */
  mapping_version_id?: string;
  /** G-18: Record-level resolution state */
  record_state?: string;
}

// ─── D1 Database Interface (minimal) ────────────────────────────────────────

interface MinimalD1Database {
  prepare(query: string): D1PreparedStatement;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  run(): Promise<{ meta: D1Meta }>;
  first(): Promise<Record<string, unknown> | null>;
  all(): Promise<{ results: Record<string, unknown>[] }>;
}

interface D1Meta {
  changed?: boolean;
  duration?: number;
  rows_read?: number;
  rows_written?: number;
}

/** Neon SQL tagged template function (from @neondatabase/serverless) */
export type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

/**
 * The real neon() client also exposes `transaction()` — structurally declared
 * here rather than on NeonSqlFunction so the driver type stays assignable.
 */
export type NeonSqlFunctionWithTransaction = NeonSqlFunction & {
  transaction?: (batch: unknown[], options?: { isolationLevel?: string }) => Promise<unknown>;
};

// ─── Boundary Guard ─────────────────────────────────────────────────────────

/**
 * R8 BOUNDARY GUARD: Canonical writes MUST go to Neon, not D1.
 *
 * This guard validates that:
 * 1. A Neon SQL function is provided (required for canonical writes)
 * 2. D1 is only used for edge cache, never as the canonical store
 *
 * If you're reading this because a test failed, it means someone tried to
 * write canonical entities to D1. That's the drift this guard prevents.
 *
 * See: docs/architecture/SPINEWORKSPACE_ARCHITECTURE.md §7.4 (R8)
 */
export function validateBoundaryGuard(
  neonSql: NeonSqlFunction | undefined,
  d1: MinimalD1Database | undefined
): { valid: boolean; error?: string } {
  if (!neonSql) {
    return {
      valid: false,
      error:
        "[CanonicalSpineWriter] R8 VIOLATION: Neon SQL function is required. " +
        "Canonical entities MUST be written to Neon PostgreSQL, not D1. " +
        "Provide DATABASE_URL to enable canonical writes.",
    };
  }
  // D1 is allowed as edge cache, but warn if it's the ONLY store
  if (d1 && !neonSql) {
    return {
      valid: false,
      error:
        "[CanonicalSpineWriter] R8 VIOLATION: Only D1 provided, no Neon. " +
        "This would make D1 the canonical store, which violates R8. " +
        "Neon PostgreSQL must be the canonical SSOT.",
    };
  }
  return { valid: true };
}

// ─── Canonical Spine Writer ─────────────────────────────────────────────────

export class CanonicalSpineWriter {
  private neonSql: NeonSqlFunction;
  private d1?: MinimalD1Database;
  private mappingResolver?: MappingResolver;
  private classifyProviderObject?: ProviderObjectClassifier;

  /**
   * @param neonSql Neon SQL function (REQUIRED — canonical SSOT)
   * @param d1 Optional D1 database for edge cache writes (best-effort)
   * @param mappingResolver Optional mapping resolver for canonical field resolution (G-18)
   * @param classifyProviderObject Optional provider-object-class classifier (G-18).
   *   When provided, the writer resolves the real ProviderObjectClass for
   *   (record.source_tool, record.type) via the connector registry instead of
   *   assuming BUSINESS_ENTITY. Backward-compatible: omitting it preserves the
   *   BUSINESS_ENTITY default for existing callers.
   *
   * R8: neonSql is required. If you're passing only D1, you're violating
   * the boundary rule. Canonical entities live in Neon, not D1.
   */
  constructor(
    neonSql: NeonSqlFunction,
    d1?: MinimalD1Database,
    mappingResolver?: MappingResolver,
    classifyProviderObject?: ProviderObjectClassifier
  ) {
    const boundary = validateBoundaryGuard(neonSql, d1);
    if (!boundary.valid) {
      throw new Error(boundary.error!);
    }
    this.neonSql = neonSql;
    this.d1 = d1;
    this.mappingResolver = mappingResolver;
    this.classifyProviderObject = classifyProviderObject;
  }

  /**
   * G-22: commit invalidate + entity + timeline atomically when the driver
   * exposes `transaction()`. Test mocks must implement the same semantics.
   */
  private async executeNeonTransaction(queries: unknown[]): Promise<void> {
    if (queries.length === 0) return;
    const sql = this.neonSql as NeonSqlFunctionWithTransaction;
    if (sql.transaction) {
      await sql.transaction(queries, { isolationLevel: "ReadCommitted" });
      return;
    }
    for (const query of queries) {
      await query;
    }
  }

  /**
   * Build evidence_refs array from field_sources provenance.
   * This is the architecturally correct home for field-level provenance
   * per the Spine ontology — evidence is a first-class concept.
   */
  private buildEvidenceRefs(record: NormalizedRecord): Array<{
    field: string;
    source_connector: string;
    source_field: string;
    extracted_at: string;
    confidence?: number;
    transforms?: string[];
  }> {
    if (!record.field_sources) return [];

    return Object.entries(record.field_sources).map(([field, src]) => ({
      field,
      source_connector: src.source_connector,
      source_field: src.source_field,
      extracted_at: src.extracted_at,
      confidence: src.confidence,
      transforms: src.transforms,
    }));
  }

  /**
   * Write a normalized record to the canonical Spine.
   *
   * 1. Maps domain type → canonical type
   * 2. Generates stable canonical_id
   * 3. Creates/updates entity in Neon spine_entities (canonical SSOT)
   * 4. Creates default relationships in Neon
   * 5. Records timeline event in Neon
   * 6. Best-effort writes to D1 edge cache for fast reads
   */
  async write(
    record: NormalizedRecord,
    options: {
      correlation_id?: string;
      create_relationships?: boolean;
      identitySourceId?: string;
      /** Stable admitted intake identity; preserved across every queued stage/retry. */
      inputEvent?: { id: string; hash: string; workspaceId: string };
      /** Skip D1 edge cache write (e.g., when D1 is unavailable) */
      skipD1?: boolean;
    } = {}
  ): Promise<CanonicalWriteResult> {
    const { correlation_id, create_relationships = true, skipD1 = false } = options;

    try {
      const data = typeof record.data === "string" ? JSON.parse(record.data) : record.data;

      // 1. Resolve through mapping plane (G-18) or fall back to legacy
      let canonical_type: string;
      let canonicalFields: Record<string, unknown>;
      let fieldResolutions: unknown[] = [];
      let mappingVersionId: string | undefined;
      let mappingVersionHash: string | undefined;

      // Always get the type mapping for default_relationships (used later)
      const mapping = getTypeMapping(record.type);

      // G-18: resolve the REAL provider object class from the connector
      // registry classifier for (source_tool, type). Falls back to
      // BUSINESS_ENTITY only when no classifier is wired or the pair is unknown.
      const providerName = record.source_tool ?? "unknown";
      const providerObjectClass: ProviderObjectClass =
        this.classifyProviderObject?.(providerName, record.type) ?? "BUSINESS_ENTITY";

      const mappingResult = this.mappingResolver?.resolve({
        tenant_id: record.tenant_id,
        provider: providerName,
        provider_object_name: record.type,
        provider_object_class: providerObjectClass,
        raw_data: data,
      });

      if (mappingResult?.has_mapping) {
        // Mapping plane resolved the record — use canonical fields
        canonical_type = mappingResult.canonical_type;
        canonicalFields = mappingResult.resolved_fields;
        fieldResolutions = mappingResult.field_resolutions;
        mappingVersionId = mappingResult.activation.mapping_version.id;
        mappingVersionHash = mappingResult.activation.mapping_version.hash;
        // Conflict gate: source_conflict resolutions must route to human review
        // via quarantine — they never write silently. "invalid" states from
        // absent optional fields are excluded from resolved_fields by the
        // mapping plane itself, so they stay on the ordinary write path.
        const conflicted = mappingResult.field_resolutions.filter(
          (resolution) => resolution.state === "source_conflict"
        );
        if (mappingResult.record_state === "source_conflict" || conflicted.length > 0) {
          const fields = conflicted.map((resolution) => resolution.canonical_field).join(", ");
          return {
            success: false,
            canonical_id: "",
            entity_type: canonical_type,
            version: 0,
            relationships_created: 0,
            neon_written: false,
            d1_written: false,
            code: "MAPPING_CONFLICT",
            error:
              `Mapping conflict (${mappingResult.record_state})` +
              (fields ? ` on fields: ${fields}` : "") +
              (mappingResult.errors.length ? ` — ${mappingResult.errors.join("; ")}` : ""),
            mapping_resolved: true,
            mapping_version_id: mappingVersionId,
            record_state: mappingResult.record_state,
          };
        }
      } else if (!mapping) {
        // No approved mapping. Keep the source type. Do not publish it as Asset.
        return {
          success: false,
          canonical_id: "",
          entity_type: record.type,
          version: 0,
          relationships_created: 0,
          neon_written: false,
          d1_written: false,
          code: "UNMAPPED_TYPE",
          error: `No canonical mapping for source type "${record.type}". Held unmapped; not classified as another entity.`,
        };
      } else {
        canonical_type = mapping.canonical_type;
        const legacyFields = extractCanonicalFields(record.type, data);
        const raw = data as Record<string, unknown>;
        const unmapped: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw)) {
          if (!(key in legacyFields)) unmapped[key] = value;
        }
        canonicalFields = {
          ...legacyFields,
          ...(Object.keys(unmapped).length > 0 ? { _unmapped: unmapped } : {}),
        };
      }

      // 2. Generate stable canonical_id
      const canonical_id = generateCanonicalId(
        record.type,
        options.identitySourceId ?? record.source_id ?? record.id,
        record.tenant_id
      );

      if (options.inputEvent) {
        if (!FORTRESS_ENTITY_TYPES.has(canonical_type)) {
          throw new Error("canonical_intake_projection_unsupported");
        }
        const raw = data as Record<string, unknown>;
        const status = String(canonicalFields.status ?? raw.status ?? "active");
        const result = await writeCanonicalIntakeEvent(this.neonSql, this.d1, options.inputEvent, {
          tenant_id: record.tenant_id,
          canonical_id,
          entity_type: canonical_type,
          name: canonicalFields.name ?? raw.name ?? record.source_id ?? record.id,
          status: FORTRESS_STATUSES.has(status) ? status : "active",
          domain: canonicalFields.domain ?? raw.domain ?? null,
          industry: canonicalFields.industry ?? raw.industry ?? null,
          role: canonicalFields.role ?? raw.role ?? null,
          department: canonicalFields.department ?? raw.department ?? null,
          data: raw,
          canonical_fields: canonicalFields,
          field_resolutions: fieldResolutions,
          mapping_version_id: mappingVersionId ?? null,
          mapping_version_hash: mappingVersionHash ?? null,
          source_connector: record.source_tool ?? null,
          source_record_id: record.source_id ?? null,
          actor_id: record.id,
          correlation_id: correlation_id ?? null,
          evidence_refs: [...this.buildEvidenceRefs(record), ...(record.workspace_hydration
            ? [{ kind: "workspace_hydration", ...record.workspace_hydration }] : [])],
        });
        return { ...result, mapping_resolved: mappingResult?.has_mapping ?? false,
          mapping_version_id: mappingVersionId,
          record_state: mappingResult?.has_mapping ? mappingResult.record_state : undefined };
      }

      const id = crypto.randomUUID();
      const timelineId = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      let neon_written = false;
      let d1_written = false;
      let outbox_id: string | undefined;

      // ── NEON WRITE (canonical SSOT — ALWAYS attempted) ───────────────────
      // G-22: version invalidation, entity insert, and timeline append commit
      // atomically in one Neon transaction. Durable promotion intent is recorded
      // as a pending outbox row BEFORE the transaction and marked ready only
      // after Neon confirms — mirroring the G-39 seam on the D1 domain path.

      const existingRows = await this.neonSql`
        SELECT id, version FROM spine_entities
        WHERE canonical_id = ${canonical_id}
          AND tenant_id = ${record.tenant_id}
          AND valid_until IS NULL
        LIMIT 1
      `;

      const existing = existingRows?.[0] as { id: string; version: number } | undefined;

      let version: number;
      let operation: "insert" | "update";

      if (existing) {
        operation = "update";
        version = ((existing.version as number) ?? 0) + 1;
      } else {
        operation = "insert";
        version = 1;
      }

      const cf = canonicalFields;
      const nameVal = (cf.name as string) ?? (data as Record<string, unknown>).name ?? null;
      const statusVal =
        (cf.status as string) ?? (data as Record<string, unknown>).status ?? "active";
      const domainVal = (cf.domain as string) ?? (data as Record<string, unknown>).domain ?? null;
      const industryVal =
        (cf.industry as string) ?? (data as Record<string, unknown>).industry ?? null;
      const roleVal = (cf.role as string) ?? (data as Record<string, unknown>).role ?? null;
      const deptVal =
        (cf.department as string) ?? (data as Record<string, unknown>).department ?? null;
      const evidenceRefs = this.buildEvidenceRefs(record);
      const timelinePayload = JSON.stringify({
        source_record: record,
        mapped_type: record.type,
      });

      const spineWriteEvent: SpineWriteEvent = {
        event: "spine.written",
        tenant_id: record.tenant_id,
        entity_id: canonical_id,
        entity_type: canonical_type,
        name: (nameVal as string | null) ?? record.source_id ?? record.id,
        source: record.source_tool ?? "pipeline",
        data: data as Record<string, unknown>,
        written_at: new Date(now * 1000).toISOString(),
      };

      if (this.d1) {
        const built = buildOutboxEventStatement(this.d1 as unknown as D1Database, spineWriteEvent);
        outbox_id = built.id;
        await built.statement.run();
      }

      const neonQueries: unknown[] = [];

      if (existing) {
        neonQueries.push(this.neonSql`
          UPDATE spine_entities
          SET valid_until = ${now}, updated_at = ${now}
          WHERE id = ${existing.id}
        `);
      }

      neonQueries.push(this.neonSql`
        INSERT INTO spine_entities (
          id, canonical_id, entity_type, tenant_id, version,
          name, status, schema_version,
          domain, industry, role, department,
          payload, canonical_fields, field_resolutions,
          mapping_version_id, mapping_version_hash,
          source_connector, source_record_id, evidence_refs,
          valid_from, valid_until, created_at, updated_at
        ) VALUES (
          ${id}, ${canonical_id}, ${canonical_type}, ${record.tenant_id}, ${version},
          ${nameVal}, ${statusVal}, ${"6.1"},
          ${domainVal}, ${industryVal}, ${roleVal}, ${deptVal},
          ${JSON.stringify(data)}, ${JSON.stringify(canonicalFields)}, ${JSON.stringify(fieldResolutions)},
          ${mappingVersionId ?? null}, ${mappingVersionHash ?? null},
          ${record.source_tool ?? null}, ${record.source_id ?? null},
          ${JSON.stringify(evidenceRefs)}, ${now}, ${null}, ${now}, ${now}
        )
        ON CONFLICT (id) DO UPDATE SET
          version = EXCLUDED.version,
          name = EXCLUDED.name,
          status = EXCLUDED.status,
          payload = EXCLUDED.payload,
          canonical_fields = EXCLUDED.canonical_fields,
          field_resolutions = EXCLUDED.field_resolutions,
          mapping_version_id = EXCLUDED.mapping_version_id,
          mapping_version_hash = EXCLUDED.mapping_version_hash,
          updated_at = EXCLUDED.updated_at
      `);

      neonQueries.push(this.neonSql`
        INSERT INTO spine_timeline (
          id, tenant_id, entity_canonical_id, entity_type, entity_version,
          event_type, operation, actor_type, actor_id, actor_connector,
          evidence_refs, correlation_id, payload, timestamp
        ) VALUES (
          ${timelineId}, ${record.tenant_id}, ${canonical_id}, ${canonical_type},
          ${version}, ${operation === "insert" ? "created" : "updated"},
          ${operation === "insert" ? "insert" : "append"}, ${"pipeline"}, ${record.id},
          ${record.source_tool ?? null}, ${JSON.stringify(evidenceRefs)},
          ${correlation_id ?? null}, ${timelinePayload},
          ${now}
        )
      `);

      await this.executeNeonTransaction(neonQueries);
      neon_written = true;

      // Read model for the workbench. Explicit mappings only — the Asset
      // fallback for an unknown provider object is not promoted.
      if (
        (mappingResult?.has_mapping || getTypeMapping(record.type)) &&
        FORTRESS_ENTITY_TYPES.has(canonical_type)
      ) {
        const fortressStatus = FORTRESS_STATUSES.has(String(statusVal))
          ? String(statusVal)
          : "active";
        try {
          await this.neonSql`
            SELECT spine.write_entity(
              ${record.tenant_id},
              ${canonical_id},
              ${canonical_type},
              ${(nameVal as string | null) ?? record.source_id ?? record.id},
              ${fortressStatus},
              ${domainVal},
              ${industryVal},
              ${"{}"}::jsonb,
              ${JSON.stringify(data)}::jsonb,
              ${JSON.stringify({ source_record_id: record.source_id ?? null })}::jsonb,
              ${JSON.stringify({
                source: record.source_tool ?? null,
                source_id: record.source_id ?? null,
              })}::jsonb,
              ${"pipeline"},
              ${record.id},
              ${correlation_id ?? null}
            )
          `;
        } catch (promoteErr) {
          console.warn(
            "[CanonicalSpineWriter] spine.current_entities promotion skipped:",
            promoteErr
          );
        }
      }

      if (outbox_id && this.d1) {
        await markOutboxReady(this.d1 as unknown as D1Database, outbox_id);
      }

      // ── D1 EDGE CACHE (best-effort, non-fatal) ──────────────────────────
      // D1 is the edge cache for fast reads. Failure here is non-fatal.
      if (this.d1 && !skipD1) {
        try {
          // Check if entity exists in D1
          const d1Existing = await this.d1
            .prepare(
              `SELECT id, version FROM spine_entities
               WHERE canonical_id = ? AND tenant_id = ? AND valid_until IS NULL`
            )
            .bind(canonical_id, record.tenant_id)
            .first();

          if (d1Existing) {
            await this.d1
              .prepare(`UPDATE spine_entities SET valid_until = ?, updated_at = ? WHERE id = ?`)
              .bind(now, now, d1Existing.id)
              .run();
          }

          await this.d1
            .prepare(
              `INSERT INTO spine_entities (
                id, canonical_id, entity_type, tenant_id, version,
                name, status, schema_version,
                domain, industry, role, department,
                payload, source_connector, source_record_id, evidence_refs,
                valid_from, valid_until, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              id,
              canonical_id,
              canonical_type,
              record.tenant_id,
              version,
              nameVal,
              statusVal,
              "1",
              domainVal,
              industryVal,
              roleVal,
              deptVal,
              JSON.stringify(data),
              record.source_tool ?? null,
              record.source_id ?? null,
              JSON.stringify(evidenceRefs),
              now,
              null,
              now,
              now
            )
            .run();

          await this.d1
            .prepare(
              `INSERT INTO spine_timeline (
                id, tenant_id, entity_canonical_id, entity_type, entity_version,
                event_type, operation, actor_type, actor_id, actor_connector,
                evidence_refs, correlation_id, payload, timestamp
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              record.tenant_id,
              canonical_id,
              canonical_type,
              version,
              operation === "insert" ? "created" : "updated",
              operation === "insert" ? "insert" : "append",
              "pipeline",
              record.id,
              record.source_tool ?? null,
              JSON.stringify(evidenceRefs),
              correlation_id ?? null,
              JSON.stringify({ source_record: record, mapped_type: record.type }),
              now
            )
            .run();

          d1_written = true;
        } catch (d1Err: any) {
          // D1 failure is non-fatal — Neon is the canonical store
          console.warn(
            `[CanonicalSpineWriter] D1 edge cache write failed (non-fatal, Neon succeeded): ${d1Err.message}`
          );
        }
      }

      // ── Create default relationships ─────────────────────────────────────
      let relationships_created = 0;
      if (create_relationships && mapping?.default_relationships) {
        for (const rel of mapping.default_relationships) {
          try {
            await this.createRelationship(
              canonical_id,
              canonical_type,
              canonical_id,
              rel.target_type_pattern,
              rel.relation_type,
              record.tenant_id,
              { auto_created: true, pattern: rel.target_type_pattern }
            );
            relationships_created++;
          } catch {
            // Relationship creation failure is non-fatal
          }
        }
      }

      return {
        success: true,
        canonical_id,
        entity_type: canonical_type,
        version,
        relationships_created,
        neon_written,
        d1_written,
        outbox_id,
        mapping_resolved: mappingResult?.has_mapping ?? false,
        mapping_version_id: mappingVersionId,
        record_state: mappingResult?.has_mapping ? mappingResult.record_state : undefined,
      };
    } catch (err: any) {
      return {
        success: false,
        canonical_id: "",
        entity_type: "",
        version: 0,
        relationships_created: 0,
        neon_written: false,
        d1_written: false,
        error: err.message,
      };
    }
  }

  /**
   * Write a batch of normalized records to the canonical Spine.
   */
  async writeBatch(
    records: NormalizedRecord[],
    options: {
      correlation_id?: string;
      create_relationships?: boolean;
    } = {}
  ): Promise<CanonicalWriteResult[]> {
    const results: CanonicalWriteResult[] = [];
    for (const record of records) {
      const result = await this.write(record, options);
      results.push(result);
    }
    return results;
  }

  /**
   * Create a relationship only when an identical current edge does not exist.
   * Provider readbacks are replayed; an edge is state, so a replay must not
   * append a second copy of the same current dependency.
   * Returns true only when a row was inserted.
   */
  async upsertRelationship(
    from_canonical_id: string,
    from_type: string,
    to_canonical_id: string,
    to_type: string,
    relation_type: string,
    tenant_id: string,
    metadata?: Record<string, unknown>
  ): Promise<boolean> {
    try {
      const now = Math.floor(Date.now() / 1000);
      const inserted = await this.neonSql`
        INSERT INTO spine_relationships (
          id, tenant_id, from_canonical_id, from_type,
          to_canonical_id, to_type, relation_type, metadata,
          valid_from, valid_until, created_at
        )
        SELECT ${crypto.randomUUID()}, ${tenant_id}, ${from_canonical_id}, ${from_type},
          ${to_canonical_id}, ${to_type}, ${relation_type}, ${JSON.stringify(metadata ?? {})},
          ${now}, ${null}, ${now}
        WHERE NOT EXISTS (
          SELECT 1 FROM spine_relationships
          WHERE tenant_id = ${tenant_id} AND from_canonical_id = ${from_canonical_id}
            AND to_canonical_id = ${to_canonical_id} AND relation_type = ${relation_type}
            AND valid_until IS NULL
        )
        RETURNING id
      `;
      return inserted.length > 0;
    } catch (err: any) {
      console.error(`[CanonicalSpineWriter] Failed to upsert relationship: ${err.message}`);
      return false;
    }
  }

  /**
   * Create a typed relationship between two canonical entities.
   */
  async createRelationship(
    from_canonical_id: string,
    from_type: string,
    to_canonical_id: string,
    to_type: string,
    relation_type: string,
    tenant_id: string,
    metadata?: Record<string, unknown>
  ): Promise<boolean> {
    try {
      const now = Math.floor(Date.now() / 1000);

      // Write relationship to Neon (canonical)
      await this.neonSql`
        INSERT INTO spine_relationships (
          id, tenant_id, from_canonical_id, from_type,
          to_canonical_id, to_type, relation_type, metadata,
          valid_from, valid_until, created_at
        ) VALUES (
          ${crypto.randomUUID()}, ${tenant_id}, ${from_canonical_id}, ${from_type},
          ${to_canonical_id}, ${to_type}, ${relation_type}, ${JSON.stringify(metadata ?? {})},
          ${now}, ${null}, ${now}
        )
      `;

      // Best-effort: write to D1 edge cache
      if (this.d1) {
        try {
          await this.d1
            .prepare(
              `INSERT INTO spine_relationships (
                id, tenant_id, from_canonical_id, from_type,
                to_canonical_id, to_type, relation_type, metadata,
                valid_from, valid_until, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              tenant_id,
              from_canonical_id,
              from_type,
              to_canonical_id,
              to_type,
              relation_type,
              JSON.stringify(metadata ?? {}),
              now,
              null,
              now
            )
            .run();
        } catch {
          // D1 failure is non-fatal
        }
      }

      return true;
    } catch (err: any) {
      console.error(`[CanonicalSpineWriter] Failed to create relationship: ${err.message}`);
      return false;
    }
  }
}

/**
 * DATABASE_URL may arrive as a plain string (var) or as a Secrets Store
 * binding object (exposes .get() -> Promise<string>). Resolve either shape.
 */
export async function resolveDatabaseUrl(env: {
  DATABASE_URL?: unknown;
  HYPERDRIVE?: { connectionString?: string } | unknown;
}): Promise<string | undefined> {
  // E2E-G12: Prefer pooled Cloudflare Hyperdrive connection string when bound to prevent Neon connection pool exhaustion
  const hyperdrive = (env as any).HYPERDRIVE;
  if (hyperdrive && typeof hyperdrive.connectionString === "string" && hyperdrive.connectionString.trim()) {
    return hyperdrive.connectionString.trim();
  }
  const v = (env as any).DATABASE_URL;
  if (!v) return undefined;
  if (typeof v === "string") return v;
  if (typeof v === "object" && typeof (v as any).get === "function") {
    return (await (v as any).get()) as string;
  }
  return undefined;
}
