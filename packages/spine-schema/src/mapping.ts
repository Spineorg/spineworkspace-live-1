// packages/spine-schema/src/mapping.ts
//
// G-18: Versioned, durable, per-tenant field-mapping plane.
//
// Canon 6.1 §11.1 requires a persistent mapping record (provider object class →
// canonical object, field → canonical field, transformation, identity, relationship,
// source precedence, conflict policy, write mode, sync direction, provenance)
// that is versioned, immutable once activated, and is the only plane through
// which connector / normalizer paths write canonical values. Canon §5–§6
// require explicit conflict states rather than silent value selection:
//
//   resolved | source_conflict | stale | unverified | missing | invalid | pending_promotion
//
// This file is the *type contract*. The pure-function plane that resolves
// through this contract lives in ./mapping-plane.ts. The durable table family
// lives in sql-migrations/085_spine_mapping_plane.sql.

import type { RootConcept } from "./entities.js";

// ─── Provider Surface ──────────────────────────────────────────────────────

/**
 * Classification of a provider object, as defined in Connector Specification §4.
 * The mapping plane rejects provider objects whose class is not registered.
 */
export type ProviderObjectClass =
  | "IDENTITY"
  | "BUSINESS_ENTITY"
  | "ACTIVITY"
  | "COMMUNICATION"
  | "DOCUMENT"
  | "TRANSACTION"
  | "FINANCIAL"
  | "WORK_ITEM"
  | "PRODUCT"
  | "ENGINEERING"
  | "ANALYTICS"
  | "PLATFORM";

/**
 * Direction of data flow the mapping declares. Read-only mappings are the
 * common case; bidirectional and writeback mappings are explicit and audited.
 */
export type SyncDirection = "inbound_only" | "outbound_only" | "bidirectional";

// ─── Transformation / Identity / Relationship Rules ───────────────────────

export type TransformKind =
  | "passthrough"
  | "trim"
  | "lowercase"
  | "uppercase"
  | "numeric_normalization"
  | "currency_resolution"
  | "date_iso8601"
  | "boolean_coercion"
  | "enum_mapping"
  | "json_extract"
  | "split"
  | "concatenate"
  | "lookup_table"
  | "regex_extract"
  | "constant"
  | "expression";

export interface FieldTransformation {
  kind: TransformKind;
  /** Optional arguments per kind — e.g. enum_mapping.literal, regex_extract.pattern. */
  args?: Record<string, unknown>;
}

export interface IdentityRule {
  /**
   * Provider field(s) whose concatenated value forms a stable provider-side
   * identity for the record. Used by `mapping-plane.resolveIdentity` to
   * detect cross-source duplicates.
   */
  provider_keys: string[];
  /**
   * Optional external identity namespace — e.g. `salesforce.Account.Id`,
   * `hubspot.Contact.vid`. Multiple namespaces per object are allowed.
   */
  namespace?: string;
}

export interface RelationshipRule {
  canonical_field: string;
  target_entity_type: RootConcept;
  /** Provider field whose value is the source key of the target. */
  provider_field: string;
  /** Optional cardinality for the relationship. */
  cardinality?: "one_to_one" | "one_to_many" | "many_to_many";
}

// ─── Conflict / Write Policies ─────────────────────────────────────────────

/**
 * Source precedence across connector categories, as defined in
 * Connector Signal Model (file (2).zip — `SpineWorkspace_Connector_Signal_Model.docx`).
 * Tied to the provider's connector category at activation time.
 */
export type SourcePrecedence = "tenant_authoritative" | "category_weighted" | "explicit_priority";

/**
 * Conflict policy applied when two or more sources contribute a value to the
 * same canonical field. The mapping plane never silently picks a value; it
 * records a `FieldResolutionState` instead.
 */
export type ConflictPolicy =
  | "first_wins"
  | "last_wins"
  | "tenant_authoritative"
  | "highest_confidence"
  | "most_recent"
  | "weighted_average"
  | "consensus"
  | "require_human_review";

/**
 * Canon §6.1 Field resolution states. The mapping plane writes one of these
 * per canonical field per record and never silently selects a value when
 * tenant policy requires resolution.
 */
export type FieldResolutionState =
  | "resolved"
  | "source_conflict"
  | "stale"
  | "unverified"
  | "missing"
  | "invalid"
  | "pending_promotion";

/**
 * Write mode the connector may use against the canonical store. The mapping
 * plane is read by both the connector (when promoting) and the pipeline (when
 * ingesting). Only `governed_canonical` is allowed to touch canonical state.
 */
export type WriteMode = "governed_canonical" | "staging_only" | "read_only" | "evidence_only";

// ─── Mapping Field Record ──────────────────────────────────────────────────

/**
 * A single field-level mapping within a MappingVersion. The mapping is
 * immutable: corrections require a new MappingVersion.
 */
export interface FieldMapping {
  /** Provider field name as it appears in the provider payload. */
  provider_field: string;
  /** Canonical field id (e.g. `Account.annual_revenue`, `Contact.email`). */
  canonical_field: string;
  /** Optional display label override; defaults to canonical field UI semantics. */
  display_label?: string;
  /** Required for non-passthrough kinds. */
  transformation: FieldTransformation;
  /** True when this field is mandatory for a valid record. */
  required: boolean;
  /** True when this field is the tenant authoritative source for the canonical value. */
  authoritative: boolean;
  /** Confidence in this mapping at activation time, 0–1. */
  confidence: number;
  /** Optional conflict policy override — defaults to the object-level conflict_policy. */
  conflict_policy?: ConflictPolicy;
}

// ─── Mapping Version (immutable) ──────────────────────────────────────────

export type MappingStatus = "draft" | "sample_passed" | "active" | "retired";

/**
 * A versioned, immutable mapping record. Once `status` becomes `active`, the
 * `version` is frozen and a new MappingVersion is required for any change.
 * The mapping plane enforces one active version per
 * `(tenant_id, provider, provider_object_class)`.
 */
export interface MappingVersion {
  // ─── Identity ───────────────────────────────────────────────────────────
  id: string;
  tenant_id: string;
  provider: string;
  provider_object_class: ProviderObjectClass;
  provider_object_name: string;
  version: number;
  /** Deterministic content hash of the mapping — used to detect equivalent drafts. */
  hash: string;
  // ─── Canonical target ──────────────────────────────────────────────────
  canonical_object: RootConcept;
  canonical_object_table: string;
  // ─── Policies ──────────────────────────────────────────────────────────
  source_precedence: SourcePrecedence;
  conflict_policy: ConflictPolicy;
  write_mode: WriteMode;
  sync_direction: SyncDirection;
  // ─── Field-level mappings ──────────────────────────────────────────────
  field_mappings: FieldMapping[];
  // ─── Identity and relationships ────────────────────────────────────────
  identity: IdentityRule;
  relationships: RelationshipRule[];
  // ─── Sample test gate (Connector Specification §3, step 9) ─────────────
  sample_test_required: boolean;
  sample_test_passed: boolean;
  sample_test_at?: string;
  sample_test_record_count?: number;
  // ─── Activation / lifecycle ─────────────────────────────────────────────
  status: MappingStatus;
  activated_at?: string;
  activated_by?: string;
  retired_at?: string;
  retired_by?: string;
  retirement_reason?: string;
  created_at: string;
  updated_at: string;
}

// ─── Field Resolution (per-record, per-field) ─────────────────────────────

/**
 * A single field's resolved value for a record, including its provenance
 * chain and conflict state. The mapping plane emits one of these per
 * canonical field per ingested record.
 */
export interface FieldResolution {
  canonical_field: string;
  /** Resolved canonical value, or null when state forbids promotion. */
  value: unknown;
  state: FieldResolutionState;
  /** All source contributions considered when resolving the field. */
  contributions: Array<{
    provider: string;
    provider_field: string;
    value: unknown;
    confidence: number;
    observed_at: string;
    source_principal?: string;
  }>;
  /** The MappingVersion used to resolve this field. */
  mapping_version_id: string;
  mapping_version_hash: string;
  /** When the field was resolved. */
  resolved_at: string;
  /** When the field became stale (revoked connection, missing sync window). */
  stale_at?: string;
  /** Reason for the current state — required when state != 'resolved'. */
  state_reason?: string;
}

// ─── Activation Envelope ──────────────────────────────────────────────────

/**
 * The full activation envelope for a (tenant, provider, object) tuple. The
 * mapping plane keeps this in process memory; durable storage lives in
 * `spine.mapping_activations` and `spine.mapping_versions`.
 */
export interface MappingActivation {
  tenant_id: string;
  provider: string;
  provider_object_class: ProviderObjectClass;
  provider_object_name: string;
  mapping_version: MappingVersion;
  /** Set of all retired version ids for the same activation key — used for fallback. */
  retired_version_ids: string[];
}
