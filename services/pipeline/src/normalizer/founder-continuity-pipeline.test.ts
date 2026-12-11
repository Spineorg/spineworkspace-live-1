import { describe, it, expect } from "vitest";
import {
  EIGHT_NORMALIZATION_STAGES,
  resolveFounderContinuitySchema,
  runEightStageContinuityPipeline,
  type ContinuityRawInputRecord,
} from "./founder-continuity-pipeline";
import { INVARIANT_BASE_FIELDS } from "@spineworkspace/spine-schema";

// Runtime-assembled secret-shaped fixture: the quarantine stage still detects it.
const GITHUB_TOKEN_FIXTURE = ["ghp_", "testfixture", "0".repeat(20)].join("");

describe("P4 · Founder Continuity 8-Stage Normalization Pipeline", () => {
  it("evolves Base Spine Schema v1 via Phase 2 propagation while preserving INVARIANT_BASE_FIELDS", () => {
    const schema = resolveFounderContinuitySchema({
      tenantId: "iw-platform",
      workspaceId: "founder-ops",
      snapshotId: "continuity-freeze-2026-11-28",
      now: "2026-11-28T06:00:00.000Z",
    });

    expect(schema.adaptationStage).toBe("adapted");
    expect(schema.adaptationCount).toBe(1);
    expect(schema.activeNamespaces).toContain("founder_continuity");
    expect(schema.entityTypes).toContain("work_item");
    expect(schema.entityTypes).toContain("decision");
    expect(schema.entityTypes).toContain("signal");
    expect(schema.entityTypes).toContain("task");
    expect(schema.entityTypes).toContain("release");
    for (const ns of schema.activeNamespaces) {
      expect(INVARIANT_BASE_FIELDS.has(ns)).toBe(false);
    }
  });

  it("processes sessions, decisions (with supersedes lineage), evidence gates, and commitments across all 8 stages", () => {
    const records: ContinuityRawInputRecord[] = [
      {
        kind: "agent_session",
        source_system: "codex",
        source_record_id: "codex:session-001",
        repo: "spineworkspace-live",
        title: "Assemble Platform Console and verify 137-op contract",
        summary: "Passed contract checks and unit tests locally.",
        status: "Done",
        observed_at: "2026-11-27T18:00:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        evidence_level: "L3",
        messages: 112,
        tool_calls: 189,
        epic: "Platform Infrastructure",
        dimension_tags: ["engineering", "execution"],
      },
      {
        kind: "architecture_decision",
        source_system: "adr-canon",
        source_record_id: "ADR-2026-11-27-01",
        repo: "spineworkspace-live",
        title: "Neon Auth canonical sign-in; Descope and Clerk superseded",
        status: "Accepted",
        observed_at: "2026-11-27T11:35:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        evidence_level: "L2",
        supersedes_id: "ADR-CLERK-CUTOVER",
        dimension_tags: ["planning", "engineering"],
      },
      {
        kind: "architecture_decision",
        source_system: "adr-canon",
        source_record_id: "ADR-2026-09-06-01",
        repo: "spineworkspace-live",
        title: "OmniRoute containment (superseded by ADR-2026-09-06-02/03)",
        status: "Superseded",
        observed_at: "2026-09-06T12:00:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        evidence_level: "L0",
        superseded_by_id: "ADR-2026-09-06-02",
        dimension_tags: ["planning"],
      },
      {
        kind: "evidence_gate",
        source_system: "spine-validator",
        source_record_id: "gate:check-architecture-boundaries",
        repo: "spineworkspace-live",
        title: "Architecture boundaries strict gate (32/32 rules pass)",
        status: "PASS",
        observed_at: "2026-11-28T05:44:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        evidence_level: "L2",
        dimension_tags: ["engineering"],
      },
      {
        kind: "unresolved_commitment",
        source_system: "readiness-audit",
        source_record_id: "P0.1:deploy-schema-ai-prod",
        repo: "spineworkspace-live",
        title: "Deploy spineworkspace-schema-ai and bind SCHEMA_AI in prod gateway",
        status: "Blocked",
        priority: "P0",
        observed_at: "2026-11-28T05:44:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        evidence_level: "L3",
        dimension_tags: ["execution", "engineering"],
      },
    ];

    const out = runEightStageContinuityPipeline({
      tenantId: "iw-platform",
      workspaceId: "founder-ops",
      snapshotId: "continuity-freeze-2026-11-28",
      records,
      now: "2026-11-28T06:00:00.000Z",
    });

    expect(out.stages_executed).toEqual(EIGHT_NORMALIZATION_STAGES);
    expect(out.stage_counts.analyze).toBe(5);
    expect(out.stage_counts.sectorized).toBe(5);
    expect(out.quarantine).toHaveLength(0);

    // Decision lineage preserved
    const superseded = out.canonical_envelopes.find((e) => e.source_record_refs[0]?.source_record_id === "ADR-2026-09-06-01");
    expect(superseded?.record_state).toBe("archived");
    expect(superseded?.tags).toContain("decision:superseded");

    const supersedesEdges = out.relations.filter((r) => r.relation_type === "supersedes");
    expect(supersedesEdges).toHaveLength(1);
    const measuredEdges = out.relations.filter((r) => r.relation_type === "measured_by");
    expect(measuredEdges).toHaveLength(1);

    // Privacy boundary: raw agent_session defaults to private visibility
    const sessionEnv = out.canonical_envelopes.find((e) => e.entity_type === "Work");
    expect(sessionEnv?.visibility_scope).toBe("private");
  });

  it("quarantines duplicates (S3), leaked secrets (S6), trivial records (S7), and unverified L5/L6 claims (S7)", () => {
    const records: ContinuityRawInputRecord[] = [
      {
        kind: "agent_session",
        source_system: "kiro-cli",
        source_record_id: "dup-1",
        repo: "spinemarketing",
        title: "Align header navigation",
        status: "Done",
        observed_at: "2026-10-22T10:00:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        is_duplicate: true,
        duplicate_of: "kiro-cli:orig-1",
      },
      {
        kind: "agent_session",
        source_system: "hermes",
        source_record_id: "secret-1",
        repo: "spineworkspace-live",
        title: `Leaked token test ${GITHUB_TOKEN_FIXTURE}`,
        status: "Done",
        observed_at: "2026-11-27T10:00:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
      },
      {
        kind: "evidence_gate",
        source_system: "manual-claim",
        source_record_id: "unverified-l6",
        repo: "account-success",
        title: "Claimed L6 customer production run without readback",
        status: "Done",
        observed_at: "2026-11-27T10:00:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        evidence_level: "L6",
        readback_verified: false,
      },
      {
        kind: "agent_session",
        source_system: "opencode",
        source_record_id: "trivial-1",
        repo: "Github",
        title: "hello",
        status: "Trivial",
        observed_at: "2026-08-11T10:00:00.000Z",
        snapshot_id: "continuity-freeze-2026-11-28",
        substantive: false,
      },
    ];

    const out = runEightStageContinuityPipeline({
      tenantId: "iw-platform",
      workspaceId: "founder-ops",
      snapshotId: "continuity-freeze-2026-11-28",
      records,
    });

    expect(out.stage_counts.sectorized).toBe(0);
    expect(out.quarantine).toHaveLength(4);
    expect(out.quarantine.map((q) => q.reason_code)).toEqual([
      "DUPLICATE_RECORD",
      "SECRET_DETECTED",
      "UNVERIFIED_L5_L6_CLAIM",
      "SANITY_THRESHOLD_FAILED",
    ]);
  });
});
