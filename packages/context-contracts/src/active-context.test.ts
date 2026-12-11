import { describe, expect, it } from "vitest";

import {
  ACTIVE_CONTEXT_CONTRACT_VERSION,
  allocateActiveContextBudget,
  buildContextAssemblyReceipt,
  parseConfigSha,
  redactBeforeInference,
  renderInferenceContextFromBundle,
  resolveConfigPin,
  type ActiveContextBundle,
} from "./active-context.js";

function createBundle(tenantId = "tenant-alpha", entityId = "acc-100"): ActiveContextBundle {
  const observedAt = "2026-10-17T00:00:00.000Z";
  return {
    contextId: "ctx-1",
    tenantId,
    principal: {
      principalId: "user-sales-1",
      sessionId: "session-1",
      roles: ["sales"],
      permissions: ["context:read"],
    },
    projection: {
      projectionId: "revenue-pipeline",
      viewId: "pipeline",
      requestedScopes: ["entity", "knowledge", "memory", "evidence", "capabilities", "ai_output"],
      relationshipTraversal: { requested: 0, applied: 0, maximum: 1 },
    },
    selection: { entityId, entityType: "account", fields: {} },
    entityContext: {
      anchor: {
        canonicalId: entityId,
        canonicalType: "account",
        lifecycleState: "active",
        externalIdentities: [],
        provenance: [],
        freshness: 1,
        evidence: [],
        knownRelationships: [],
        unresolvedLinks: [],
        uncertainties: [],
      },
      resolvedRelatedEntities: [],
      coverage: 0,
      freshness: 1,
      confidence: 1,
      evidence: [],
      provenance: [],
      knownRelationships: [],
      unresolvedLinks: [],
      uncertainties: [],
    },
    entity360: null,
    formation: {
      state: "not_formed",
      anchorEntityId: entityId,
      resolvedRelatedEntityCount: 0,
      requiredRelationshipGroups: ["contacts"],
      satisfiedRelationshipGroups: [],
      missingRelationshipGroups: ["contacts"],
      requiredRelationshipClasses: [],
      satisfiedRelationshipClasses: [],
      missingRelationshipClasses: [],
      unresolvedLinks: [],
      uncertainties: [],
      coverage: 0,
      freshness: 1,
      confidence: 1,
      evidenceCount: 0,
      evaluatedAt: observedAt,
      policyVersion: "1.0",
    },
    knowledge: { items: [], completeness: "none", missingSources: [] },
    memory: { work: [], entity: [], organization: [], user: [], session: [] },
    evidence: { items: [], aiOutputs: [] },
    capabilities: [],
    policy: {
      policyId: "pol-1",
      version: "1.0",
      evaluatedAt: observedAt,
      maximumRelationshipDepth: 1,
      redactedFields: [],
      allowDegradedEntity360: false,
      allowedScopes: ["entity", "knowledge", "memory", "evidence", "capabilities", "ai_output"],
    },
    freshness: { status: "unknown", sources: [] },
    uncertainty: { items: [], unresolvedLinkCount: 0 },
    returnState: { route: "/pipeline", projectionId: "revenue-pipeline", selectionId: entityId },
    assemblyIntent: { purpose: "Review account expansion" },
    receipt: buildContextAssemblyReceipt({
      pin: { configSha: "c".repeat(64), configAuthority: "compiled" },
      policyId: "pol-1",
      policyVersion: "1.0",
      assembledAt: observedAt,
      sourceRefs: [],
    }),
    expiresAt: "2026-10-17T00:30:00.000Z",
  };
}

describe("ActiveContextBundle", () => {
  it("publishes the bounded contract version from its canonical package", () => {
    expect(ACTIVE_CONTEXT_CONTRACT_VERSION).toBe("active-context.v1");
  });
});

describe("EffectiveConfig pin on the context receipt", () => {
  it("accepts a 64-character hex SHA and rejects anything else", () => {
    expect(parseConfigSha("A".repeat(64))).toBe("a".repeat(64));
    expect(parseConfigSha("not-a-sha")).toBeNull();
    expect(parseConfigSha("")).toBeNull();
    expect(parseConfigSha(undefined)).toBeNull();
  });

  it("never invents a SHA when the pin is missing or malformed", () => {
    expect(resolveConfigPin(undefined, "compiled")).toEqual({
      configSha: null,
      configAuthority: "unknown",
    });
    expect(resolveConfigPin("zzz", "legacy")).toEqual({
      configSha: null,
      configAuthority: "unknown",
    });
    const sha = "b".repeat(64);
    expect(resolveConfigPin(sha, "compiled")).toEqual({
      configSha: sha,
      configAuthority: "compiled",
    });
  });

  it("forces receipt authority unknown when SHA is absent", () => {
    const receipt = buildContextAssemblyReceipt({
      pin: { configSha: null, configAuthority: "compiled" },
      policyId: "policy-1",
      policyVersion: "1",
      assembledAt: "2026-08-09T10:00:00.000Z",
      sourceRefs: ["crm:account-1", "crm:account-1"],
    });
    expect(receipt.configSha).toBeNull();
    expect(receipt.configAuthority).toBe("unknown");
    expect(receipt.sourceRefs).toEqual(["crm:account-1"]);
  });
});

describe("Typed ActiveContextBundle budget allocation & pre-inference redaction", () => {
  it("redacts secrets, tokens, SSNs, and policy-specified fields before inference", () => {
    const sample = {
      tenantId: "t-acme",
      api_key: "sk-live-abcdef1234567890abcdef",
      nested: {
        note: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig and SSN 123-45-6789",
        compensation_band: "$240,000",
      },
    };
    const res = redactBeforeInference(sample, ["compensation_band"]);
    expect(res.redacted.api_key).toBe("[REDACTED_CREDENTIAL]");
    expect(res.redacted.nested.compensation_band).toBe("[REDACTED_CREDENTIAL]");
    expect(res.redacted.nested.note).toContain("[REDACTED_CREDENTIAL]");
    expect(res.redacted.nested.note).toContain("[REDACTED_SSN]");
    expect(res.redactionCount).toBeGreaterThanOrEqual(3);
  });

  it("allocates budgets across all 6 typed sections while preserving sourceRefs and filtering unbound AI outputs", () => {
    const mockBundle: ActiveContextBundle = {
      ...createBundle(),
      assemblyIntent: { purpose: "Review account expansion", workId: "work-200" },
      canonicalSpine: {
        plane: "neon",
        role: "canonical_fact",
        tenantId: "tenant-alpha",
        entityId: "acc-100",
        record: {
          id: "acc-100",
          name: "GlobalTech Ltd",
          status: "healthy",
          owner: "user-sales-1",
          arr: 120000,
          api_secret: "should-be-redacted",
        },
        queriedAt: "2026-10-17T00:00:00.000Z",
      },
      workRoot: {
        workId: "work-200",
        objectType: "deal_acceleration",
        title: "Close Q4 Expansion",
        status: "in_progress",
        priority: "high",
        ownerUserId: "user-sales-1",
        accountId: "acc-100",
        linkedEntityId: "acc-100",
        neighborhood: { entityIds: ["acc-100"], accountId: "acc-100" },
        source: "spine_work_item",
        updatedAt: "2026-10-17T00:00:00.000Z",
      },
      businessContext: {
        objectiveId: "obj-growth",
        objectiveLabel: "Net Retention > 120%",
        goalId: "goal-rev-q4",
        goalLabel: "Q4 Enterprise Expansion",
        kpis: [
          {
            dimension: "net_revenue_retention",
            label: "Net Revenue Retention",
            unit: "%",
            currentValue: 118,
            targetValue: 120,
          },
          {
            dimension: "arr",
            label: "ARR",
            unit: "USD",
            currentValue: 120000,
            targetValue: 150000,
          },
        ],
        chainComplete: true,
        source: "projection_engine",
      },
      ranking: {
        score: 0.95,
        workId: "work-200",
        configSha: "c".repeat(64),
        contributions: [
          {
            key: "sig-expansion-1",
            source: "signal",
            authority: "spine",
            points: 0.95,
            detail: "Recent expansion signal linked to the selected account and Work",
            evidenceRefs: ["sig:sig-expansion-1"],
          },
        ],
        missing: [],
        conflicts: [],
        bounded: {
          relatedEntitiesConsidered: 0,
          relatedEntitiesCapped: false,
          signalsConsidered: 1,
          signalsCapped: false,
          evidenceConsidered: 2,
          evidenceCapped: false,
          relationshipDepthApplied: 0,
          relationshipDepthCapped: false,
        },
        evaluatedAt: "2026-10-17T00:00:00.000Z",
      },
      knowledge: {
        items: [
          {
            knowledgeId: "kn-1",
            summary: "Volume discount tiers for >50 seats",
            sourceRefs: ["kb:pricing-v2"],
            authority: "derived",
            role: "context_item",
          },
        ],
        completeness: "complete",
        missingSources: [],
      },
      memory: {
        work: [],
        entity: [
          {
            memoryId: "mem-1",
            summary: "Champion prefers annual billing",
            confidence: 0.92,
            sourceRefs: ["call:transcript-88"],
            observedAt: "2026-10-17T00:00:00.000Z",
          },
        ],
        organization: [],
        user: [],
        session: [],
      },
      evidence: {
        items: [
          {
            evidenceId: "ev-stale",
            summary: "Old usage snapshot",
            sourceRef: "usage:2025",
            observedAt: "2025-01-01T00:00:00.000Z",
            freshness: "historical",
            authority: "system_of_record",
            redacted: false,
          },
          {
            evidenceId: "ev-live",
            summary: "Seat utilization crossed 95%",
            sourceRef: "sig:sig-expansion-1",
            observedAt: "2026-10-17T00:00:00.000Z",
            freshness: "live",
            authority: "derived",
            redacted: false,
          },
        ],
        aiOutputs: [
          {
            outputId: "out-valid",
            content: "Propose 50-seat expansion tier",
            evidenceIds: ["ev-live"],
            uncertainty: [],
          },
          {
            outputId: "out-dropped",
            content: "Historical trend note",
            evidenceIds: ["ev-stale"],
            uncertainty: [],
          },
        ],
      },
      capabilities: [
        {
          capabilityId: "crm.deal.update",
          allowed: true,
          reason: "Current scoped grant permits a proposal with approval",
          requiresApproval: true,
        },
      ],
      policy: {
        policyId: "pol-1",
        version: "1.0",
        evaluatedAt: "2026-10-17T00:00:00.000Z",
        maximumRelationshipDepth: 1,
        redactedFields: [],
        allowDegradedEntity360: false,
        allowedScopes: ["entity", "knowledge", "memory", "evidence", "capabilities", "ai_output"],
      },
      freshness: {
        status: "live",
        sources: [
          {
            sourceRef: "sig:sig-expansion-1",
            observedAt: "2026-10-17T00:00:00.000Z",
            status: "live",
          },
        ],
      },
      uncertainty: {
        items: [],
        unresolvedLinkCount: 0,
      },
      receipt: buildContextAssemblyReceipt({
        pin: { configSha: "c".repeat(64), configAuthority: "compiled" },
        policyId: "pol-1",
        policyVersion: "1.0",
        assembledAt: "2026-10-17T00:00:00.000Z",
        sourceRefs: ["sig:sig-expansion-1", "kb:pricing-v2"],
      }),
    };

    const selection = allocateActiveContextBudget(mockBundle, {
      maxKpis: 1,
      maxSignalsAndEvidence: 1,
    });

    expect(selection.workAndObjectives.businessContext?.kpis).toHaveLength(1);
    expect(selection.workAndObjectives.businessContext?.kpis[0].dimension).toBe("net_revenue_retention");
    expect(selection.signalsAndKpiEvidence.items).toHaveLength(1);
    expect(selection.signalsAndKpiEvidence.items[0].evidenceId).toBe("ev-live");
    // AI output referencing evicted evidence is filtered out
    expect(selection.signalsAndKpiEvidence.aiOutputs).toHaveLength(1);
    expect(selection.signalsAndKpiEvidence.aiOutputs[0].outputId).toBe("out-valid");
    // Pre-inference redaction caught api_secret
    expect(selection.canonicalEntities.canonicalSpine?.record.api_secret).toBe("[REDACTED_CREDENTIAL]");
    expect(selection.provenanceAndUncertainty.redactionsApplied).toBe(1);
    expect(selection.workAndObjectives.sourceRefs).toContain("sig:sig-expansion-1");
    expect(selection.canonicalEntities.sourceRefs).toContain("neon:acc-100");
    expect(selection.signalsAndKpiEvidence.sourceRefs).toEqual(["sig:sig-expansion-1"]);
    expect(selection.knowledgeAndContinuity.sourceRefs).toEqual(["kb:pricing-v2", "call:transcript-88"]);
    expect(selection.provenanceAndUncertainty.sourceRefs).toEqual(expect.arrayContaining([
      "sig:sig-expansion-1", "kb:pricing-v2", "call:transcript-88", "neon:acc-100",
    ]));

    const rendered = renderInferenceContextFromBundle(selection);
    expect(rendered).toContain("=== 1. CURRENT WORK & OBJECTIVE CHAIN ===");
    expect(rendered).toContain("=== 6. PROVENANCE, FRESHNESS & UNCERTAINTY ===");
    expect(rendered).not.toContain("should-be-redacted");
  });

  it("preserves goalsContext in workAndObjectives during allocateActiveContextBudget", () => {
    const bundleWithGoals: ActiveContextBundle = {
      ...createBundle("tenant-goals", "acc-goals"),
      contextId: "ctx-goals-1",
      goalsContext: {
        contract_version: "goals-canvas.v1",
        operating_profile_ref: {
          profile_id: "opp_1",
          version: 1,
          primary_category: "product",
          active_categories: ["product"],
        },
        evaluations: [
          {
            evaluation_id: "eval-1",
            goal_id: "goal-time-to-value",
            goal_title: "Reduce Time to Initial Customer Value",
            progress: 0.85,
            result: "on_track",
            evaluated_at: "2026-10-17T00:00:00.000Z",
          },
        ],
      },
    };

    const allocated = allocateActiveContextBudget(bundleWithGoals);
    expect(allocated.workAndObjectives.goalsContext).toBeDefined();
    expect(allocated.workAndObjectives.goalsContext?.operating_profile_ref?.primary_category).toBe("product");
    expect(allocated.workAndObjectives.goalsContext?.evaluations).toHaveLength(1);

    const prompt = renderInferenceContextFromBundle(allocated);
    expect(prompt).toContain("Reduce Time to Initial Customer Value");
  });

  it.each([
    { name: "zero", budgets: { maxRelatedEntities: 0 }, expected: 0 },
    { name: "one", budgets: { maxRelatedEntities: 1 }, expected: 1 },
    { name: "default", budgets: {}, expected: 15 },
  ])("bounds current related entities with the $name budget without requiring Entity 360", ({ budgets, expected }) => {
    const bundle = createBundle();
    bundle.entityContext.resolvedRelatedEntities = Array.from({ length: 18 }, (_, index) => ({
      ...bundle.entityContext.anchor,
      canonicalId: `contact-${index}`,
      canonicalType: "contact",
      evidence: [{
        sourceRef: `crm:contact-${index}`,
        observedAt: "2026-10-17T00:00:00.000Z",
        summary: index === 0 ? "Bearer abcdefghijklmnopqrstuvwxyz012345" : "Current contact",
      }],
      relationship: { relationshipType: "contact_of", relationshipClass: "business" },
    }));
    const before = structuredClone(bundle);

    const selected = allocateActiveContextBudget(bundle, budgets);
    const related = selected.canonicalEntities.entityContext.resolvedRelatedEntities;

    expect(bundle.entity360).toBeNull();
    expect(selected.canonicalEntities.relatedEntityCount).toBe(expected);
    expect(related.map((entity) => entity.canonicalId)).toEqual(
      Array.from({ length: expected }, (_, index) => `contact-${index}`)
    );
    expect(renderInferenceContextFromBundle(selected)).not.toContain('"canonicalId":"contact-17"');
    expect(renderInferenceContextFromBundle(selected)).not.toContain("abcdefghijklmnopqrstuvwxyz012345");
    if (expected > 0) {
      expect(related[0].evidence[0]).toEqual({
        sourceRef: "crm:contact-0",
        observedAt: "2026-10-17T00:00:00.000Z",
        summary: "[REDACTED_CREDENTIAL]",
      });
    }
    expect(bundle).toEqual(before);
  });

  it.each(["formed", "degraded"] as const)("counts current disclosure independently of a %s Entity 360 projection", (state) => {
    const bundle = createBundle();
    bundle.entityContext.resolvedRelatedEntities = [{
      ...bundle.entityContext.anchor,
      canonicalId: "contact-current",
      canonicalType: "contact",
      relationship: { relationshipType: "contact_of", relationshipClass: "business" },
    }];
    const older = createBundle();
    older.entityContext.resolvedRelatedEntities = [{
      ...older.entityContext.anchor,
      canonicalId: "contact-old",
      canonicalType: "contact",
      relationship: { relationshipType: "contact_of", relationshipClass: "business" },
    }];
    bundle.formation = { ...bundle.formation, state, resolvedRelatedEntityCount: 1 };
    bundle.entity360 = {
      entityContext: older.entityContext,
      formation: { ...older.formation, state: "formed", resolvedRelatedEntityCount: 1 },
    };
    const before = structuredClone(bundle);

    const selected = allocateActiveContextBudget(bundle);

    expect(selected.canonicalEntities.relatedEntityCount).toBe(1);
    expect(selected.canonicalEntities.entityContext.resolvedRelatedEntities.map((entity) => entity.canonicalId))
      .toEqual(["contact-current"]);
    expect(renderInferenceContextFromBundle(selected)).not.toContain("contact-old");
    expect(bundle).toEqual(before);
  });
});
