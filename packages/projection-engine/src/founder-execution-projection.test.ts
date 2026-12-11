import { describe, it, expect } from "vitest";
import {
  deriveFounderExecutionProjection,
  type CanonicalContinuityEnvelopeView,
  type DimensionEvidenceInput,
} from "./founder-execution-projection";

const sampleEnvelopes: CanonicalContinuityEnvelopeView[] = [
  {
    id: "canon_work_1",
    tenant_id: "iw-platform",
    workspace_id: "founder-ops",
    entity_type: "Work",
    source_primary: "codex",
    record_state: "active",
    freshness_at: "2026-11-28T05:00:00.000Z",
    confidence: 0.9,
    provenance: {
      source_system: "codex",
      source_record_id: "codex:1",
      ingested_at: "2026-11-28T05:45:00.000Z",
    },
    evidence_refs: ["snapshot:continuity-freeze-2026-11-28:codex:1"],
    tags: ["agent_session", "evidence:L3"],
    data: { title: "Platform console assembly", status: "Done", evidence_level: "L3", repo: "spineworkspace-live" },
  },
  {
    id: "canon_dec_active",
    tenant_id: "iw-platform",
    workspace_id: "founder-ops",
    entity_type: "Decision",
    source_primary: "adr-canon",
    record_state: "active",
    freshness_at: "2026-11-27T11:35:00.000Z",
    confidence: 0.95,
    provenance: {
      source_system: "adr-canon",
      source_record_id: "ADR-2026-11-27-01",
      ingested_at: "2026-11-28T05:45:00.000Z",
    },
    evidence_refs: ["snapshot:continuity-freeze-2026-11-28:ADR-2026-11-27-01"],
    tags: ["architecture_decision", "evidence:L2"],
    data: {
      title: "Neon Auth canonical sign-in",
      status: "Accepted",
      evidence_level: "L2",
      supersedes_id: "ADR-CLERK-CUTOVER",
      superseded_by_id: null,
    },
  },
  {
    id: "canon_dec_superseded",
    tenant_id: "iw-platform",
    workspace_id: "founder-ops",
    entity_type: "Decision",
    source_primary: "adr-canon",
    record_state: "archived",
    freshness_at: "2026-09-06T12:00:00.000Z",
    confidence: 0.9,
    provenance: {
      source_system: "adr-canon",
      source_record_id: "ADR-2026-09-06-01",
      ingested_at: "2026-11-28T05:45:00.000Z",
    },
    evidence_refs: ["snapshot:continuity-freeze-2026-11-28:ADR-2026-09-06-01"],
    tags: ["architecture_decision", "decision:superseded", "evidence:L0"],
    data: {
      title: "OmniRoute containment",
      status: "Superseded",
      evidence_level: "L0",
      supersedes_id: null,
      superseded_by_id: "ADR-2026-09-06-02",
    },
  },
  {
    id: "canon_commit_p0",
    tenant_id: "iw-platform",
    workspace_id: "founder-ops",
    entity_type: "Task",
    source_primary: "readiness-audit",
    record_state: "active",
    freshness_at: "2026-11-28T05:44:00.000Z",
    confidence: 1.0,
    provenance: {
      source_system: "readiness-audit",
      source_record_id: "P0.1",
      ingested_at: "2026-11-28T05:45:00.000Z",
    },
    evidence_refs: ["snapshot:continuity-freeze-2026-11-28:P0.1"],
    tags: ["unresolved_commitment", "priority:P0", "evidence:L3"],
    data: {
      title: "Deploy spineworkspace-schema-ai in prod",
      priority: "P0",
      status: "Blocked",
      repo: "spineworkspace-live",
      evidence_level: "L3",
    },
  },
];

const sampleDimensions: DimensionEvidenceInput[] = [
  {
    dimension: "planning",
    activityScore: 91,
    rawVerifiedScore: 84,
    verifiedCeiling: "L3",
    verifiedEvidence: ["99 ADRs", "32/32 boundaries pass"],
    blockingGaps: ["34 unmanaged wrangler configs"],
  },
  {
    dimension: "engineering",
    activityScore: 90,
    rawVerifiedScore: 79,
    verifiedCeiling: "L3",
    verifiedEvidence: ["1,041 test files", "218/218 spine-schema tests pass"],
    blockingGaps: ["verify-gateway-bindings prod 26/27 (missing SCHEMA_AI)"],
  },
  {
    dimension: "execution",
    activityScore: 93,
    rawVerifiedScore: 92, // Intentionally above L3 cap (70) to verify anti-inflation cap!
    verifiedCeiling: "L3",
    verifiedEvidence: ["5,864 product commits", "59-day streak"],
    blockingGaps: ["0/7 core tracks at L6 external prod proof"],
  },
  {
    dimension: "steering",
    activityScore: 87,
    rawVerifiedScore: 80,
    verifiedCeiling: "L3",
    verifiedEvidence: ["15 agent surfaces", "14 disciplined reverts"],
    blockingGaps: ["21 blocked sessions"],
  },
  {
    dimension: "product_instinct",
    activityScore: 81,
    rawVerifiedScore: 64,
    verifiedCeiling: "L3",
    verifiedEvidence: ["Account Success + TAM wedge locked", "10 Workbench Rules"],
    blockingGaps: ["0 live external CSM/TAM design-partner runs"],
  },
];

describe("P4 · Derived Founder Execution Projection", () => {
  it("enforces anti-inflation L0-L6 ceiling caps, preserves lineage, and labels as independent/non-YC-certified", () => {
    const proj = deriveFounderExecutionProjection({
      snapshotId: "continuity-freeze-2026-11-28",
      projectionVersion: "founder-exec.v1",
      stateVersion: "1.0.1",
      tenantId: "iw-platform",
      workspaceId: "founder-ops",
      traceId: "trace-p4-test",
      canonicalEnvelopes: sampleEnvelopes,
      dimensionInputs: sampleDimensions,
      now: new Date("2026-11-28T06:00:00.000Z"),
    });

    expect(proj.derivedFromCanonicalSpine).toBe(true);
    expect(proj.certification.ycCertified).toBe(false);
    expect(proj.certification.assessmentKind).toBe("independent_paxel_inspired");
    expect(proj.domainSnapshot.domains).toHaveLength(2);

    // Anti-inflation cap verified: execution at L3 cannot exceed 70 despite activityScore=93 & rawVerifiedScore=92
    const execDim = proj.dimensions.find((d) => d.dimension === "execution")!;
    expect(execDim.evidenceCalibratedScore).toBe(70);
    expect(execDim.ceilingCapApplied).toBe(true);
    expect(execDim.calibrationDelta).toBe(-23);

    expect(proj.canonicalCounts.activeDecisions).toBe(1);
    expect(proj.canonicalCounts.supersededDecisions).toBe(1);
    expect(proj.canonicalCounts.unresolvedCommitments).toBe(1);
    expect(proj.regressions).toHaveLength(0);
  });

  it("detects score drops, L-level ceiling downgrades, new P0 blockers, and quarantine spikes", () => {
    const baseline = deriveFounderExecutionProjection({
      snapshotId: "snap-1",
      projectionVersion: "founder-exec.v1",
      stateVersion: "1.0.1",
      tenantId: "iw-platform",
      workspaceId: "founder-ops",
      traceId: "trace-1",
      canonicalEnvelopes: sampleEnvelopes,
      dimensionInputs: sampleDimensions,
      quarantinedCount: 2,
      now: new Date("2026-11-28T06:00:00.000Z"),
    });

    const degradedDims = sampleDimensions.map((d) =>
      d.dimension === "engineering"
        ? { ...d, rawVerifiedScore: 68, verifiedCeiling: "L2" as const }
        : d
    );
    const withNewP0 = [
      ...sampleEnvelopes,
      {
        ...sampleEnvelopes[3],
        id: "canon_commit_p0_2",
        data: { ...sampleEnvelopes[3].data, title: "New P0 regression", priority: "P0" },
      },
    ];

    const regressed = deriveFounderExecutionProjection({
      snapshotId: "snap-2",
      projectionVersion: "founder-exec.v1",
      stateVersion: "1.0.2",
      tenantId: "iw-platform",
      workspaceId: "founder-ops",
      traceId: "trace-2",
      canonicalEnvelopes: withNewP0,
      dimensionInputs: degradedDims,
      previousProjection: baseline,
      quarantinedCount: 12,
      previousQuarantinedCount: 2,
      now: new Date("2026-11-29T06:00:00.000Z"),
    });

    const codes = regressed.regressions.map((r) => r.code);
    expect(codes).toContain("COMPOSITE_SCORE_DROP");
    expect(codes).toContain("DIMENSION_SCORE_DROP");
    expect(codes).toContain("EVIDENCE_CEILING_DOWNGRADE");
    expect(codes).toContain("NEW_P0_COMMITMENTS");
    expect(codes).toContain("QUARANTINE_SPIKE");
  });
});
