/**
 * Founder Execution Report — Derived Spine Projection
 *
 * Exposes the 5-dimension Paxel-inspired founder execution assessment STRICTLY as
 * a derived projection over canonical Spine records (UniversalSpineEnvelope shape),
 * NEVER as a separate source of truth.
 *
 * Enforces L0–L6 evidence discipline:
 * - Activity volume (sessions, commits, LOC) is reported separately from verified
 *   execution outcomes.
 * - Each Paxel dimension's evidence-calibrated score is strictly bounded by its
 *   verified L0–L6 evidence ceiling; activity volume cannot inflate scores past
 *   the verified operational ceiling.
 * - Clearly marks the output as independent & YC Paxel-inspired (NOT YC-certified).
 */

import {
  composeProjectionSnapshot,
  type DomainSourceReport,
  type ProjectionSnapshotResponse,
} from "./domain-projection-composer";

export type EvidenceTier = "L0" | "L1" | "L2" | "L3" | "L4" | "L5" | "L6";

export type PaxelDimensionId =
  | "planning"
  | "engineering"
  | "execution"
  | "steering"
  | "product_instinct";

/** Minimal canonical Spine record shape read by this derived projection. */
export interface CanonicalContinuityEnvelopeView {
  id: string;
  tenant_id: string;
  workspace_id: string;
  entity_type: string;
  source_primary?: string;
  record_state: string;
  freshness_at: string;
  confidence: number;
  provenance: {
    source_system: string;
    source_record_id?: string;
    ingested_at: string;
    lineage?: string[];
  };
  evidence_refs: string[];
  tags: string[];
  custom_fields?: Record<string, unknown>;
  data: Record<string, unknown>;
}

export interface DimensionEvidenceInput {
  dimension: PaxelDimensionId;
  /** Activity/volume signal (0-100), explicitly separated from operational verification. */
  activityScore: number;
  /** Evidence-calibrated score (0-100) audited against L0–L6 outcomes. */
  rawVerifiedScore: number;
  /** Highest operational tier verified for this dimension. */
  verifiedCeiling: EvidenceTier;
  /** Concrete verified evidence statements. */
  verifiedEvidence: string[];
  /** Concrete blocking gaps preventing a higher L-level. */
  blockingGaps: string[];
}

export interface DerivedDimensionScore {
  dimension: PaxelDimensionId;
  activityScore: number;
  evidenceCalibratedScore: number;
  calibrationDelta: number;
  verifiedCeiling: EvidenceTier;
  ceilingCapApplied: boolean;
  verifiedEvidence: string[];
  blockingGaps: string[];
}

export interface DecisionLineageEntry {
  canonicalId: string;
  title: string;
  status: string;
  supersededById: string | null;
  supersedesId: string | null;
  sourceSystem: string;
  observedAt: string;
}

export interface UnresolvedCommitmentEntry {
  canonicalId: string;
  title: string;
  priority: string;
  status: string;
  repo: string;
  sourceSystem: string;
}

export interface RegressionFinding {
  code:
    | "COMPOSITE_SCORE_DROP"
    | "DIMENSION_SCORE_DROP"
    | "EVIDENCE_CEILING_DOWNGRADE"
    | "NEW_P0_COMMITMENTS"
    | "QUARANTINE_SPIKE";
  severity: "warning" | "critical";
  detail: string;
}

export interface FounderExecutionProjection {
  projectionKind: "derived_founder_execution_report";
  /** Explicitly derived from canonical Spine envelopes — never a separate SSOT. */
  derivedFromCanonicalSpine: true;
  /** Mandatory disclosure: independent assessment, NOT YC-certified. */
  certification: {
    assessmentKind: "independent_paxel_inspired";
    ycCertified: false;
    officialYCPaxelSeparate: true;
    disclosure: string;
  };
  snapshotId: string;
  generatedAt: string;
  tenantId: string;
  workspaceId: string;
  /** Standard Spine ProjectionSnapshotResponse composed via domain-projection-composer. */
  domainSnapshot: ProjectionSnapshotResponse;
  /** Record counts derived strictly from input canonical envelopes. */
  canonicalCounts: {
    totalEnvelopes: number;
    byEntityType: Record<string, number>;
    byEvidenceTier: Record<EvidenceTier, number>;
    activeDecisions: number;
    supersededDecisions: number;
    unresolvedCommitments: number;
  };
  /** 5-axis Paxel-inspired scores with explicit Activity vs. L0–L6 Evidence separation. */
  dimensions: DerivedDimensionScore[];
  compositeActivityScore: number;
  compositeEvidenceCalibratedScore: number;
  calibrationGap: number;
  decisionLineage: DecisionLineageEntry[];
  unresolvedCommitments: UnresolvedCommitmentEntry[];
  regressions: RegressionFinding[];
}

const EVIDENCE_RANK: Record<EvidenceTier, number> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
  L5: 5,
  L6: 6,
};

/**
 * Maximum allowable score per verified operational ceiling for outcome-gated
 * dimensions (Execution & Product Instinct cannot claim 90+ at L3/L4 without
 * live L5/L6 verification).
 */
const CEILING_MAX_SCORE: Record<PaxelDimensionId, Record<EvidenceTier, number>> = {
  planning: { L0: 70, L1: 78, L2: 84, L3: 88, L4: 92, L5: 96, L6: 100 },
  engineering: { L0: 55, L1: 65, L2: 75, L3: 82, L4: 88, L5: 95, L6: 100 },
  execution: { L0: 40, L1: 50, L2: 60, L3: 70, L4: 78, L5: 90, L6: 100 },
  steering: { L0: 60, L1: 68, L2: 76, L3: 84, L4: 90, L5: 95, L6: 100 },
  product_instinct: { L0: 50, L1: 58, L2: 62, L3: 68, L4: 75, L5: 88, L6: 100 },
};

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function asEvidenceTier(value: unknown): EvidenceTier {
  if (
    value === "L0" ||
    value === "L1" ||
    value === "L2" ||
    value === "L3" ||
    value === "L4" ||
    value === "L5" ||
    value === "L6"
  ) {
    return value;
  }
  return "L0";
}

export interface DeriveFounderExecutionProjectionInput {
  snapshotId: string;
  projectionVersion: string;
  stateVersion: string;
  tenantId: string;
  workspaceId: string;
  traceId: string;
  canonicalEnvelopes: readonly CanonicalContinuityEnvelopeView[];
  dimensionInputs: readonly DimensionEvidenceInput[];
  previousProjection?: FounderExecutionProjection | null;
  quarantinedCount?: number;
  previousQuarantinedCount?: number;
  now?: Date;
}

/**
 * Composes a derived FounderExecutionProjection directly from canonical Spine
 * envelopes and verified L0–L6 evidence records.
 */
export function deriveFounderExecutionProjection(
  input: DeriveFounderExecutionProjectionInput
): FounderExecutionProjection {
  const now = input.now ?? new Date();
  const byEntityType: Record<string, number> = {};
  const byEvidenceTier: Record<EvidenceTier, number> = {
    L0: 0,
    L1: 0,
    L2: 0,
    L3: 0,
    L4: 0,
    L5: 0,
    L6: 0,
  };

  const decisionLineage: DecisionLineageEntry[] = [];
  const unresolvedCommitments: UnresolvedCommitmentEntry[] = [];
  let latestObservedAt: string | null = null;

  for (const env of input.canonicalEnvelopes) {
    byEntityType[env.entity_type] = (byEntityType[env.entity_type] ?? 0) + 1;
    const tier = asEvidenceTier(env.data.evidence_level ?? env.custom_fields?.evidence_level);
    byEvidenceTier[tier] += 1;

    if (env.freshness_at && (!latestObservedAt || env.freshness_at > latestObservedAt)) {
      latestObservedAt = env.freshness_at;
    }

    if (env.entity_type === "Decision") {
      decisionLineage.push({
        canonicalId: env.id,
        title: String(env.data.title ?? env.id),
        status: String(env.data.status ?? env.record_state),
        supersededById: (env.data.superseded_by_id as string | null) ?? null,
        supersedesId: (env.data.supersedes_id as string | null) ?? null,
        sourceSystem: env.provenance.source_system,
        observedAt: env.freshness_at,
      });
    }

    if (
      env.entity_type === "Task" ||
      (env.entity_type === "Work" &&
        ["blocked", "in progress", "open", "pending"].includes(
          String(env.data.status ?? "").toLowerCase()
        ))
    ) {
      unresolvedCommitments.push({
        canonicalId: env.id,
        title: String(env.data.title ?? env.id),
        priority: String(env.data.priority ?? "P2"),
        status: String(env.data.status ?? "open"),
        repo: String(env.data.repo ?? "workspace"),
        sourceSystem: env.provenance.source_system,
      });
    }
  }

  // Enforce strict L0–L6 ceiling cap on every dimension so activity cannot inflate scores
  const dimensions: DerivedDimensionScore[] = input.dimensionInputs.map((d) => {
    const cap = CEILING_MAX_SCORE[d.dimension][d.verifiedCeiling];
    const boundedActivity = clampScore(d.activityScore);
    const calibrated = clampScore(Math.min(d.rawVerifiedScore, cap));
    return {
      dimension: d.dimension,
      activityScore: boundedActivity,
      evidenceCalibratedScore: calibrated,
      calibrationDelta: Math.round((calibrated - boundedActivity) * 10) / 10,
      verifiedCeiling: d.verifiedCeiling,
      ceilingCapApplied: d.rawVerifiedScore > cap,
      verifiedEvidence: [...d.verifiedEvidence],
      blockingGaps: [...d.blockingGaps],
    };
  });

  const compositeActivityScore =
    dimensions.length > 0
      ? clampScore(dimensions.reduce((acc, d) => acc + d.activityScore, 0) / dimensions.length)
      : 0;
  const compositeEvidenceCalibratedScore =
    dimensions.length > 0
      ? clampScore(
          dimensions.reduce((acc, d) => acc + d.evidenceCalibratedScore, 0) / dimensions.length
        )
      : 0;

  // Compose standard Spine DomainProjection snapshot via existing projection-engine composer
  const workReport: DomainSourceReport = {
    domain: "work",
    ownerReportedAt: latestObservedAt,
    freshnessWindowMs: 24 * 60 * 60 * 1000,
    confidence: input.canonicalEnvelopes.length > 0 ? 0.9 : 0,
    score: compositeEvidenceCalibratedScore,
    capabilityIds: ["continuity.context.get"],
    normalizedContextKeys: [`snapshot:${input.snapshotId}`, "entity:Work", "entity:Decision"],
  };
  const outcomesReport: DomainSourceReport = {
    domain: "outcomes",
    ownerReportedAt: latestObservedAt,
    freshnessWindowMs: 24 * 60 * 60 * 1000,
    confidence: byEvidenceTier.L5 + byEvidenceTier.L6 > 0 ? 0.95 : 0.65,
    score:
      dimensions.find((d) => d.dimension === "execution")?.evidenceCalibratedScore ??
      compositeEvidenceCalibratedScore,
    capabilityIds: ["projection.profile.get"],
    normalizedContextKeys: [
      `snapshot:${input.snapshotId}`,
      `evidence:L3=${byEvidenceTier.L3}`,
      `evidence:L4=${byEvidenceTier.L4}`,
      `evidence:L5=${byEvidenceTier.L5}`,
      `evidence:L6=${byEvidenceTier.L6}`,
    ],
  };

  const domainSnapshot = composeProjectionSnapshot({
    snapshotId: input.snapshotId,
    projectionVersion: input.projectionVersion,
    stateVersion: input.stateVersion,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    traceId: input.traceId,
    capabilityIds: ["continuity.context.get", "projection.profile.get"],
    evidenceResolved: input.canonicalEnvelopes.length > 0,
    domains: ["work", "outcomes"],
    reports: [workReport, outcomesReport],
    now,
  });

  // Regression detection against prior derived projection
  const regressions: RegressionFinding[] = [];
  if (input.previousProjection) {
    const prev = input.previousProjection;
    if (compositeEvidenceCalibratedScore < prev.compositeEvidenceCalibratedScore - 1.5) {
      regressions.push({
        code: "COMPOSITE_SCORE_DROP",
        severity: "critical",
        detail: `Composite calibrated score dropped from ${prev.compositeEvidenceCalibratedScore} to ${compositeEvidenceCalibratedScore}`,
      });
    }
    for (const dim of dimensions) {
      const prevDim = prev.dimensions.find((p) => p.dimension === dim.dimension);
      if (!prevDim) continue;
      if (dim.evidenceCalibratedScore < prevDim.evidenceCalibratedScore - 2) {
        regressions.push({
          code: "DIMENSION_SCORE_DROP",
          severity: "warning",
          detail: `${dim.dimension} calibrated score dropped from ${prevDim.evidenceCalibratedScore} to ${dim.evidenceCalibratedScore}`,
        });
      }
      if (EVIDENCE_RANK[dim.verifiedCeiling] < EVIDENCE_RANK[prevDim.verifiedCeiling]) {
        regressions.push({
          code: "EVIDENCE_CEILING_DOWNGRADE",
          severity: "critical",
          detail: `${dim.dimension} verified ceiling regressed from ${prevDim.verifiedCeiling} to ${dim.verifiedCeiling}`,
        });
      }
    }
    const prevP0 = prev.unresolvedCommitments.filter((c) => c.priority === "P0").length;
    const curP0 = unresolvedCommitments.filter((c) => c.priority === "P0").length;
    if (curP0 > prevP0) {
      regressions.push({
        code: "NEW_P0_COMMITMENTS",
        severity: "critical",
        detail: `Unresolved P0 commitments increased from ${prevP0} to ${curP0}`,
      });
    }
    if (
      typeof input.quarantinedCount === "number" &&
      typeof input.previousQuarantinedCount === "number" &&
      input.quarantinedCount > input.previousQuarantinedCount + 5
    ) {
      regressions.push({
        code: "QUARANTINE_SPIKE",
        severity: "warning",
        detail: `Pipeline quarantine count spiked from ${input.previousQuarantinedCount} to ${input.quarantinedCount}`,
      });
    }
  }

  const supersededDecisions = decisionLineage.filter(
    (d) => d.supersededById !== null || d.status.toLowerCase() === "superseded"
  ).length;

  return {
    projectionKind: "derived_founder_execution_report",
    derivedFromCanonicalSpine: true,
    certification: {
      assessmentKind: "independent_paxel_inspired",
      ycCertified: false,
      officialYCPaxelSeparate: true,
      disclosure:
        "Independent founder execution assessment modeled on YC Paxel dimensions and audited against L0–L6 evidence. Not an official YC-certified Paxel assessment.",
    },
    snapshotId: input.snapshotId,
    generatedAt: now.toISOString(),
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    domainSnapshot,
    canonicalCounts: {
      totalEnvelopes: input.canonicalEnvelopes.length,
      byEntityType,
      byEvidenceTier,
      activeDecisions: decisionLineage.length - supersededDecisions,
      supersededDecisions,
      unresolvedCommitments: unresolvedCommitments.length,
    },
    dimensions,
    compositeActivityScore,
    compositeEvidenceCalibratedScore,
    calibrationGap:
      Math.round((compositeEvidenceCalibratedScore - compositeActivityScore) * 10) / 10,
    decisionLineage,
    unresolvedCommitments,
    regressions,
  };
}
