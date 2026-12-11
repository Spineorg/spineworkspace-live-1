/**
 * Founder Continuity — Canonical 8-Stage Normalization Pipeline Adapter
 *
 * Reuses the existing canonical Adaptive Spine schema (@spineworkspace/spine-schema),
 * canonical entity-type ontology (../canonical/entity-type-map), and canonical
 * deduplication (./normalize#generateDedupKey) to process multi-agent engineering
 * continuity datasets through all 8 mandatory normalization stages (KT Note §7):
 *
 *   S1. ANALYZE   — Entity detection, Adaptive Spine schema resolution, SHA-256 fingerprint
 *   S2. CLASSIFY  — Domain routing, sensitivity/visibility scope, L0–L6 evidence tier
 *   S3. FILTER    — Tenant boundary, schema allowlist, deterministic dedup/idempotency
 *   S4. REFINE    — Provider-independent field normalization (GATE-08), redaction, cross-refs
 *   S5. EXTRACT   — Canon 6.1 §3 UniversalSpineEnvelope construction with full provenance
 *   S6. VALIDATE  — Required fields, ISO timestamps, invariant field protection, zero secrets
 *   S7. SANITY    — Business rule sanity scoring (>= 70 required); L5/L6 readback guard
 *   S8. SECTORIZE — Canonical Spine sector routing (build/decide/run/grow/cross) + lineage graph
 *
 * Strictly read-only / pure transformation: introduces NO parallel memory store and
 * NO competing canonical schema.
 */

import {
  createInitialBaseTenantSchema,
  createUniversalSpineEnvelope,
  INVARIANT_BASE_FIELDS,
  propagateDataAndAdaptTenantSchema,
  type TenantAdaptiveSchemaState,
  type UniversalSpineEnvelope,
  type VisibilityScope,
} from "@spineworkspace/spine-schema";
import {
  generateCanonicalId,
  getCanonicalType,
  getDomainForEntityType,
} from "../canonical/entity-type-map";
import { generateDedupKey } from "./normalize";

export type EvidenceLevel = "L0" | "L1" | "L2" | "L3" | "L4" | "L5" | "L6";

export type PipelineStageName =
  | "analyze"
  | "classify"
  | "filter"
  | "refine"
  | "extract"
  | "validate"
  | "sanity"
  | "sectorize";

export const EIGHT_NORMALIZATION_STAGES: readonly PipelineStageName[] = Object.freeze([
  "analyze",
  "classify",
  "filter",
  "refine",
  "extract",
  "validate",
  "sanity",
  "sectorize",
]);

export type ContinuitySourceKind =
  | "agent_session"
  | "git_commit"
  | "architecture_decision"
  | "evidence_gate"
  | "unresolved_commitment";

export interface ContinuityRawInputRecord {
  kind: ContinuitySourceKind;
  source_system: string;
  source_record_id: string;
  repo?: string;
  title: string;
  summary?: string;
  status: string;
  observed_at: string;
  snapshot_id: string;
  content_sha256?: string;
  evidence_level?: EvidenceLevel;
  readback_verified?: boolean;
  /** Optional decision supersession lineage */
  supersedes_id?: string;
  superseded_by_id?: string;
  /** Optional metric/activity counters (provenance metadata only, never overrides L0-L6) */
  messages?: number;
  tool_calls?: number;
  files_touched?: number;
  insertions?: number;
  deletions?: number;
  epic?: string;
  priority?: "P0" | "P1" | "P2" | "P3";
  dimension_tags?: Array<"planning" | "engineering" | "execution" | "steering" | "product_instinct">;
  evidence_refs?: string[];
  tags?: string[];
  is_duplicate?: boolean;
  duplicate_of?: string | null;
  substantive?: boolean;
  privacy_scope?: VisibilityScope;
}

export interface CanonicalSpineRelation {
  relation_type: "supersedes" | "derived_from" | "measured_by" | "produces" | "governs";
  from_id: string;
  to_id: string;
  provenance_source: string;
  observed_at: string;
}

export interface QuarantineRecord {
  source_record_id: string;
  source_system: string;
  stage: PipelineStageName;
  reason_code:
    | "TENANT_REQUIRED"
    | "UNMAPPED_ENTITY_TYPE"
    | "DUPLICATE_RECORD"
    | "VALIDATION_FAILED"
    | "SECRET_DETECTED"
    | "SANITY_THRESHOLD_FAILED"
    | "UNVERIFIED_L5_L6_CLAIM";
  detail: string;
  sanity_score?: number;
}

export interface StageAuditCounts {
  analyze: number;
  classify: number;
  filter_passed: number;
  filter_quarantined: number;
  refine: number;
  extract: number;
  validate_passed: number;
  validate_quarantined: number;
  sanity_passed: number;
  sanity_quarantined: number;
  sectorized: number;
}

export interface SectorizedContinuityOutput {
  tenant_schema: TenantAdaptiveSchemaState;
  stages_executed: readonly PipelineStageName[];
  stage_counts: StageAuditCounts;
  canonical_envelopes: UniversalSpineEnvelope<Record<string, unknown>>[];
  sectors: Record<string, UniversalSpineEnvelope<Record<string, unknown>>[]>;
  relations: CanonicalSpineRelation[];
  quarantine: QuarantineRecord[];
}

const SECRET_REGEX =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})|\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{18,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{10,})/i;

const EVIDENCE_RANK: Record<EvidenceLevel, number> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
  L5: 5,
  L6: 6,
};

const SOURCE_KIND_TO_SPINE_KEY: Record<ContinuitySourceKind, string> = {
  agent_session: "work_item",
  git_commit: "release",
  architecture_decision: "decision",
  evidence_gate: "signal",
  unresolved_commitment: "task",
};

function sanitizeString(value: string | undefined): string {
  if (!value) return "";
  return value
    .replace(/(?:file:\/\/)?(?:\/Users|\/home)\/[A-Za-z0-9._-]+/g, "~")
    .replace(/\s+/g, " ")
    .trim();
}

function stableFingerprint(parts: string[]): string {
  // Deterministic 64-bit FNV-1a hex fingerprint (pure Workers/Node compatible)
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  const input = parts.join("|");
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Provisions Base Spine Schema v1 and adapts it via Phase 2 propagation for
 * founder engineering continuity, preserving all INVARIANT_BASE_FIELDS.
 */
export function resolveFounderContinuitySchema(params: {
  tenantId: string;
  workspaceId: string;
  snapshotId: string;
  now?: string;
}): TenantAdaptiveSchemaState {
  const base = createInitialBaseTenantSchema({
    tenantId: params.tenantId,
    workspaceId: params.workspaceId,
    ownerType: "organization",
    now: params.now,
  });

  return propagateDataAndAdaptTenantSchema(base, {
    connectorId: "founder-continuity-harvester",
    namespace: "founder_continuity",
    entityTypes: [
      "work_item",
      "decision",
      "signal",
      "task",
      "release",
      "repository",
      "kpi",
    ],
    domains: ["founder-ops", "engineering"],
    capabilities: [
      "continuity.context.get",
      "projection.profile.get",
      "schema.adaptive.propagate",
    ],
    industryVertical: "b2b-saas-ai-infrastructure",
    attributes: {
      snapshot_id: params.snapshotId,
      evidence_scale: "L0-L6",
      derived_projection_only: true,
    },
    rawPayloadId: params.snapshotId,
    confidenceScore: 1.0,
    propagatedAt: params.now,
  });
}

/**
 * Runs a batch of frozen continuity records through all 8 mandatory Spine
 * normalization stages (S1 Analyze → S8 Sectorize) without mutating source
 * files or introducing a parallel storage schema.
 */
export function runEightStageContinuityPipeline(params: {
  tenantId: string;
  workspaceId: string;
  snapshotId: string;
  records: readonly ContinuityRawInputRecord[];
  now?: string;
}): SectorizedContinuityOutput {
  const now = params.now ?? new Date().toISOString();
  const tenantSchema = resolveFounderContinuitySchema({
    tenantId: params.tenantId,
    workspaceId: params.workspaceId,
    snapshotId: params.snapshotId,
    now,
  });

  const stageCounts: StageAuditCounts = {
    analyze: 0,
    classify: 0,
    filter_passed: 0,
    filter_quarantined: 0,
    refine: 0,
    extract: 0,
    validate_passed: 0,
    validate_quarantined: 0,
    sanity_passed: 0,
    sanity_quarantined: 0,
    sectorized: 0,
  };

  const canonicalEnvelopes: UniversalSpineEnvelope<Record<string, unknown>>[] = [];
  const sectors: Record<string, UniversalSpineEnvelope<Record<string, unknown>>[]> = {
    build: [],
    decide: [],
    run: [],
    grow: [],
    cross: [],
  };
  const relations: CanonicalSpineRelation[] = [];
  const quarantine: QuarantineRecord[] = [];
  const seenDedupKeys = new Set<string>();
  const allowedEntitySet = new Set(tenantSchema.entityTypes);

  for (const raw of params.records) {
    // ── S1. ANALYZE ──────────────────────────────────────────────────────────
    stageCounts.analyze += 1;
    const spineKey = SOURCE_KIND_TO_SPINE_KEY[raw.kind];
    const canonicalType = getCanonicalType(spineKey);
    const fingerprint =
      raw.content_sha256 ||
      stableFingerprint([raw.source_system, raw.source_record_id, raw.title, raw.observed_at]);

    if (!params.tenantId || !params.tenantId.trim()) {
      stageCounts.filter_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "analyze",
        reason_code: "TENANT_REQUIRED",
        detail: "Missing verified tenant_id boundary",
      });
      continue;
    }

    if (!canonicalType || !allowedEntitySet.has(spineKey)) {
      stageCounts.filter_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "analyze",
        reason_code: "UNMAPPED_ENTITY_TYPE",
        detail: `Entity key "${spineKey}" is not mapped in canonical Spine ontology or tenant schema`,
      });
      continue;
    }

    // ── S2. CLASSIFY ─────────────────────────────────────────────────────────
    stageCounts.classify += 1;
    const domainSector = getDomainForEntityType(spineKey);
    const evidenceLevel: EvidenceLevel =
      raw.evidence_level ??
      (raw.kind === "architecture_decision"
        ? "L0"
        : raw.kind === "git_commit"
          ? "L1"
          : raw.kind === "agent_session"
            ? raw.status === "Done"
              ? "L2"
              : "L1"
            : raw.kind === "evidence_gate"
              ? "L3"
              : "L0");
    const visibilityScope: VisibilityScope =
      raw.privacy_scope ??
      (raw.kind === "agent_session" ? "private" : "tenant");
    const classification =
      visibilityScope === "private" ? "private" : "internal";

    // ── S3. FILTER (Tenant boundary + Canonical Dedup / Idempotency) ─────────
    const dedupKey = generateDedupKey(spineKey, params.tenantId, {
      external_id: raw.source_record_id,
      source_system: raw.source_system,
    });
    if (raw.is_duplicate || seenDedupKeys.has(dedupKey)) {
      stageCounts.filter_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "filter",
        reason_code: "DUPLICATE_RECORD",
        detail: raw.duplicate_of
          ? `Duplicate of ${raw.duplicate_of} (preserved in P0 snapshot, excluded from canonical truth)`
          : `Duplicate canonical dedup key ${dedupKey}`,
      });
      continue;
    }
    seenDedupKeys.add(dedupKey);
    stageCounts.filter_passed += 1;

    // ── S4. REFINE (Provider-Independent Canonical Fields — GATE-08) ─────────
    stageCounts.refine += 1;
    const cleanTitle = sanitizeString(raw.title);
    const cleanSummary = sanitizeString(raw.summary);
    const cleanRepo = sanitizeString(raw.repo || "workspace");
    const canonicalId = generateCanonicalId(spineKey, `${raw.source_system}:${raw.source_record_id}`, params.tenantId);

    // Strip any reserved base-field collision in custom extension payload
    const safeCustomFields: Record<string, unknown> = {
      source_kind: raw.kind,
      source_surface: raw.source_system,
      snapshot_id: raw.snapshot_id,
      dedup_key: dedupKey,
      fingerprint,
      evidence_level: evidenceLevel,
      evidence_rank: EVIDENCE_RANK[evidenceLevel],
      readback_verified: Boolean(raw.readback_verified),
      dimension_tags: raw.dimension_tags ?? [],
    };
    for (const key of Object.keys(safeCustomFields)) {
      if (INVARIANT_BASE_FIELDS.has(key)) {
        delete safeCustomFields[key];
      }
    }

    const recordState =
      raw.superseded_by_id || raw.status.toLowerCase() === "superseded"
        ? "archived"
        : raw.status.toLowerCase() === "blocked" || raw.status.toLowerCase() === "in progress"
          ? "active"
          : "active";

    // ── S5. EXTRACT (Canon 6.1 §3 UniversalSpineEnvelope) ────────────────────
    stageCounts.extract += 1;
    const envelope = createUniversalSpineEnvelope<Record<string, unknown>>({
      id: canonicalId,
      tenant_id: params.tenantId,
      workspace_id: params.workspaceId,
      entity_type: canonicalType,
      source_system: raw.source_system,
      source_record_id: raw.source_record_id,
      external_ids: {
        [raw.source_system]: raw.source_record_id,
        canonical_dedup: dedupKey,
      },
      source_systems: [raw.source_system],
      source_primary: raw.source_system,
      source_record_refs: [
        {
          source_system: raw.source_system,
          source_record_id: raw.source_record_id,
          source_entity_type: raw.kind,
          observed_at: raw.observed_at,
          version: tenantSchema.schemaVersion,
        },
      ],
      schema_version: tenantSchema.schemaVersion,
      created_at: raw.observed_at,
      updated_at: raw.observed_at,
      first_seen_at: raw.observed_at,
      last_seen_at: raw.observed_at,
      freshness_at: raw.observed_at,
      record_state: recordState,
      confidence: raw.readback_verified ? 1.0 : evidenceLevel >= "L3" ? 0.9 : 0.75,
      visibility_scope: visibilityScope,
      classification,
      provenance: {
        source_system: raw.source_system,
        source_record_id: raw.source_record_id,
        source_timestamp: raw.observed_at,
        ingested_at: now,
        normalized_by: "founder-continuity-8stage-v1",
        normalization_version: tenantSchema.schemaVersion,
        confidence: raw.readback_verified ? 1.0 : 0.85,
        lineage: [
          `snapshot:${raw.snapshot_id}`,
          `fingerprint:${fingerprint}`,
          ...(raw.supersedes_id ? [`supersedes:${raw.supersedes_id}`] : []),
          ...(raw.superseded_by_id ? [`superseded_by:${raw.superseded_by_id}`] : []),
        ],
        reconciliation_status: raw.readback_verified ? "reconciled" : "pending",
      },
      evidence_refs: [
        ...(raw.evidence_refs ?? []),
        `snapshot:${raw.snapshot_id}:${raw.source_record_id}`,
      ],
      tags: [
        ...new Set([
          raw.kind,
          `surface:${raw.source_system}`,
          `repo:${cleanRepo}`,
          `evidence:${evidenceLevel}`,
          ...(raw.epic ? [`epic:${raw.epic}`] : []),
          ...(raw.priority ? [`priority:${raw.priority}`] : []),
          ...(raw.superseded_by_id ? ["decision:superseded"] : []),
          ...(raw.tags ?? []),
        ]),
      ],
      custom_fields: safeCustomFields,
      data: {
        title: cleanTitle,
        summary: cleanSummary,
        status: raw.status,
        repo: cleanRepo,
        epic: raw.epic ?? null,
        priority: raw.priority ?? null,
        evidence_level: evidenceLevel,
        readback_verified: Boolean(raw.readback_verified),
        supersedes_id: raw.supersedes_id ?? null,
        superseded_by_id: raw.superseded_by_id ?? null,
        substantive: raw.substantive ?? true,
        activity_metrics: {
          messages: raw.messages ?? 0,
          tool_calls: raw.tool_calls ?? 0,
          files_touched: raw.files_touched ?? 0,
          insertions: raw.insertions ?? 0,
          deletions: raw.deletions ?? 0,
        },
      },
    });

    // ── S6. VALIDATE (Schema + Secret Zero-Leak Guard) ───────────────────────
    const serialized = JSON.stringify(envelope);
    if (SECRET_REGEX.test(serialized)) {
      stageCounts.validate_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "validate",
        reason_code: "SECRET_DETECTED",
        detail: "Record matched credential/token regex; quarantined before sectorization",
      });
      continue;
    }

    if (!cleanTitle || !raw.observed_at || Number.isNaN(Date.parse(raw.observed_at))) {
      stageCounts.validate_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "validate",
        reason_code: "VALIDATION_FAILED",
        detail: "Missing required title or valid ISO-8601 observed_at timestamp",
      });
      continue;
    }
    stageCounts.validate_passed += 1;

    // ── S7. SANITY (Score >= 70 Required + L5/L6 Honest Evidence Rule) ───────
    let sanityScore = 100;
    if ((evidenceLevel === "L5" || evidenceLevel === "L6") && !raw.readback_verified) {
      stageCounts.sanity_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "sanity",
        reason_code: "UNVERIFIED_L5_L6_CLAIM",
        detail: `Claimed ${evidenceLevel} without readback_verified=true (violates L0-L6 evidence rule)`,
        sanity_score: 40,
      });
      continue;
    }
    if (raw.substantive === false) {
      sanityScore -= 35; // Trivial/empty session quarantined below 70 threshold
    }
    if (!raw.snapshot_id) {
      sanityScore -= 40;
    }

    if (sanityScore < 70) {
      stageCounts.sanity_quarantined += 1;
      quarantine.push({
        source_record_id: raw.source_record_id,
        source_system: raw.source_system,
        stage: "sanity",
        reason_code: "SANITY_THRESHOLD_FAILED",
        detail: `Sanity score ${sanityScore} < 70 threshold (non-substantive or incomplete provenance)`,
        sanity_score: sanityScore,
      });
      continue;
    }
    stageCounts.sanity_passed += 1;

    // ── S8. SECTORIZE (Canonical Spine Sectors + Lineage Relations) ──────────
    stageCounts.sectorized += 1;
    canonicalEnvelopes.push(envelope);
    const targetSector = sectors[domainSector] ?? sectors.cross;
    targetSector.push(envelope);

    if (raw.supersedes_id) {
      relations.push({
        relation_type: "supersedes",
        from_id: canonicalId,
        to_id: generateCanonicalId("decision", raw.supersedes_id, params.tenantId),
        provenance_source: raw.source_system,
        observed_at: raw.observed_at,
      });
    }
    if (raw.kind === "evidence_gate") {
      relations.push({
        relation_type: "measured_by",
        from_id: generateCanonicalId("repository", cleanRepo, params.tenantId),
        to_id: canonicalId,
        provenance_source: raw.source_system,
        observed_at: raw.observed_at,
      });
    }
  }

  return {
    tenant_schema: tenantSchema,
    stages_executed: EIGHT_NORMALIZATION_STAGES,
    stage_counts: stageCounts,
    canonical_envelopes: canonicalEnvelopes,
    sectors,
    relations,
    quarantine,
  };
}
