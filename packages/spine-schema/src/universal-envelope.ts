/**
 * Universal Spine Record Envelope & Standard Table Envelope
 *
 * Implements Canon 6.1 §3 (Universal Spine Record Envelope) and
 * Architecture Manifest §6 (Standard envelope on every tenant table).
 *
 * The Business Context Spine is the logical canonical contract for organizational
 * operating context. Every canonical entity carries this common envelope to ensure
 * consistency, security, confidence tracking, data provenance, and tenant isolation.
 */

export type RecordState = "active" | "inactive" | "archived" | "deleted" | "unknown";

export type VisibilityScope = "tenant" | "team" | "private" | "restricted";

export type SpineDataClassification =
  | "public"
  | "internal"
  | "confidential"
  | "restricted"
  | "pii"
  | "pci"
  | "sensitive"
  | "private"
  | "tenant";

/** Exact reference to a provider record */
export interface SourceRecordRef {
  source_system: string;
  source_record_id: string;
  source_entity_type?: string;
  observed_at: string;
  version?: string;
}

/** Human/AI traceable link back to the source system */
export interface SourceLink {
  source_system: string;
  label: string;
  url: string;
  icon?: string;
}

/** Provenance tracking for source, transformation, and lineage */
export interface RecordProvenance {
  source_system: string;
  source_record_id?: string;
  source_field?: string;
  source_timestamp?: string;
  ingested_at: string;
  normalized_by?: string;
  normalization_version?: string;
  confidence?: number;
  lineage?: string[];
  reconciliation_status?: "pending" | "reconciled" | "exception" | "manual";
}

/**
 * Canon 6.1 §3 Universal Spine Record Envelope (26 fields).
 *
 * Every canonical entity MUST carry this common envelope.
 * `confidence` MUST NOT authorize mutation. Authority comes from Governance.
 */
export interface UniversalSpineEnvelope<TData = Record<string, unknown>> {
  /** Spine identity (UUID/string) */
  id: string;
  /** Tenant boundary */
  tenant_id: string;
  /** Workspace boundary */
  workspace_id: string;
  /** Canonical entity type (e.g. "Account", "Opportunity", "Ticket", "KPI", "Work") */
  entity_type: string;
  /** Provider/source identifiers (e.g. { hubspot: "123", salesforce: "001xx" }) */
  external_ids: Record<string, string>;
  /** Systems contributing data */
  source_systems: string[];
  /** Current authoritative source where defined */
  source_primary?: string;
  /** Exact provider record references */
  source_record_refs: SourceRecordRef[];
  /** Human/AI traceable source links */
  source_links: SourceLink[];
  /** Canonical schema version */
  schema_version: string;
  /** Provider/source version where available */
  source_version?: string;
  /** Creation time (ISO-8601) */
  created_at: string;
  /** Last canonical update (ISO-8601) */
  updated_at: string;
  /** First ingestion time (ISO-8601) */
  first_seen_at: string;
  /** Last observed in source (ISO-8601) */
  last_seen_at: string;
  /** Soft deletion/tombstone (ISO-8601 / null) */
  deleted_at?: string | null;
  /** Active/inactive/deleted/unknown */
  record_state: RecordState;
  /** Data confidence (0.0 - 1.0); never authority */
  confidence: number;
  /** Freshness reference timestamp (ISO-8601) */
  freshness_at: string;
  /** Source, transformation, and lineage provenance */
  provenance: RecordProvenance;
  /** Supporting evidence references (e.g. document IDs, message IDs) */
  evidence_refs: string[];
  /** Visibility scope: tenant/team/private/restricted */
  visibility_scope: VisibilityScope;
  /** Classification: sensitivity/data class */
  classification: SpineDataClassification;
  /** Responsible human or role ID */
  owner_id?: string;
  /** Controlled classification tags */
  tags: string[];
  /** Tenant extension without changing core semantics */
  custom_fields?: Record<string, unknown>;
  /** The typed business context payload */
  data: TData;
}

/**
 * Standard table envelope present on every tenant storage table
 * (Architecture manifest §6: id, tenant_id, workspace_id, version, status,
 * created_by, updated_by, trace_id, correlation_id, metadata).
 */
export interface StandardTenantTableEnvelope {
  id: string;
  tenant_id: string;
  workspace_id: string;
  version: number;
  status: string;
  created_by?: string;
  updated_by?: string;
  created_at: string;
  updated_at: string;
  trace_id?: string;
  correlation_id?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Creates a compliant UniversalSpineEnvelope with canonical defaults.
 */
export function createUniversalSpineEnvelope<TData = Record<string, unknown>>(
  params: {
    id: string;
    tenant_id: string;
    workspace_id: string;
    entity_type: string;
    data: TData;
    owner_id?: string;
    source_system?: string;
    source_record_id?: string;
  } & Partial<UniversalSpineEnvelope<TData>>
): UniversalSpineEnvelope<TData> {
  const now = new Date().toISOString();
  const sourceSys = params.source_system ?? params.source_primary ?? "spineworkspace";

  return {
    id: params.id,
    tenant_id: params.tenant_id,
    workspace_id: params.workspace_id,
    entity_type: params.entity_type,
    external_ids:
      params.external_ids ??
      (params.source_record_id ? { [sourceSys]: params.source_record_id } : {}),
    source_systems: params.source_systems ?? [sourceSys],
    source_primary: params.source_primary ?? sourceSys,
    source_record_refs:
      params.source_record_refs ??
      (params.source_record_id
        ? [
            {
              source_system: sourceSys,
              source_record_id: params.source_record_id,
              observed_at: now,
            },
          ]
        : []),
    source_links: params.source_links ?? [],
    schema_version: params.schema_version ?? "6.1.0",
    source_version: params.source_version,
    created_at: params.created_at ?? now,
    updated_at: params.updated_at ?? now,
    first_seen_at: params.first_seen_at ?? now,
    last_seen_at: params.last_seen_at ?? now,
    deleted_at: params.deleted_at ?? null,
    record_state: params.record_state ?? "active",
    confidence: params.confidence ?? 1.0,
    freshness_at: params.freshness_at ?? now,
    provenance: params.provenance ?? {
      source_system: sourceSys,
      source_record_id: params.source_record_id,
      ingested_at: now,
      confidence: params.confidence ?? 1.0,
    },
    evidence_refs: params.evidence_refs ?? [],
    visibility_scope: params.visibility_scope ?? "tenant",
    classification: params.classification ?? "internal",
    owner_id: params.owner_id,
    tags: params.tags ?? [],
    custom_fields: params.custom_fields ?? {},
    data: params.data,
  };
}
