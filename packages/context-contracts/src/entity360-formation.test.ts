import { describe, expect, it } from "vitest";

import {
  assembleEntity360,
  assessEntity360Formation,
  type Entity360FormationInput,
} from "./entity360-formation.js";
import { createEntityContext } from "./entity-context.js";

// @ts-expect-error ActiveContextBundle must not also be an unversioned export of @spineworkspace/types.
type PrematureDuplicateActiveContextBundle = import("@spineworkspace/types").ActiveContextBundle;

const policy = {
  version: "entity360-policy.v1",
  minimumResolvedRelatedEntities: 2,
  requiredRelationshipGroups: ["stakeholder", "work"],
  minimumEvidenceCount: 2,
  minimumCoverage: 1,
  minimumFreshness: 0.8,
  minimumConfidence: 0.8,
};

function fixture(overrides: Partial<Entity360FormationInput> = {}): Entity360FormationInput {
  return {
    anchor: {
      canonicalId: "org_anchor",
      canonicalType: "Organization",
      lifecycleState: "active",
      externalIdentities: [{ source: "crm", externalId: "account-1" }],
      provenance: [{ sourceRef: "crm:account-1", observedAt: "2026-08-09T00:00:00.000Z" }],
      freshness: 1,
      evidence: [
        { sourceRef: "crm:account-1", observedAt: "2026-08-09T00:00:00.000Z" },
        { sourceRef: "billing:customer-1", observedAt: "2026-08-09T00:00:00.000Z" },
      ],
      knownRelationships: [],
      unresolvedLinks: [],
      uncertainties: [],
    },
    resolvedRelatedEntities: [
      {
        canonicalId: "usr_alex",
        canonicalType: "Person",
        lifecycleState: "active",
        externalIdentities: [],
        provenance: [{ sourceRef: "crm:contact-1", observedAt: "2026-08-09T00:00:00.000Z" }],
        freshness: 1,
        evidence: [],
        knownRelationships: [],
        unresolvedLinks: [],
        uncertainties: [],
        relationship: {
          relationshipType: "sponsors",
          relationshipGroup: "stakeholder",
          relationshipClass: "stakeholder",
        },
      },
      {
        canonicalId: "prj_launch",
        canonicalType: "Project",
        lifecycleState: "active",
        externalIdentities: [],
        provenance: [{ sourceRef: "pm:project-1", observedAt: "2026-08-09T00:00:00.000Z" }],
        freshness: 1,
        evidence: [],
        knownRelationships: [],
        unresolvedLinks: [],
        uncertainties: [],
        relationship: {
          relationshipType: "has_project",
          relationshipGroup: "work",
          relationshipClass: "work-item",
        },
      },
    ],
    coverage: 1,
    freshness: 1,
    confidence: 1,
    evaluatedAt: "2026-08-09T00:00:00.000Z",
    policy,
    ...overrides,
  };
}

describe("Entity 360 formation", () => {
  it("reports not_formed for an anchor-only live entity and never projects a 360", () => {
    const input = fixture({ resolvedRelatedEntities: [] });

    expect(assessEntity360Formation(input).state).toBe("not_formed");
    expect(assembleEntity360(input)).toBeNull();
  });

  it("reports forming with exactly one resolved related canonical entity", () => {
    const input = fixture({
      resolvedRelatedEntities: fixture().resolvedRelatedEntities.slice(0, 1),
    });

    const assessment = assessEntity360Formation(input);

    expect(assessment.state).toBe("forming");
    expect(assessment.resolvedRelatedEntityCount).toBe(1);
    expect(assessment.missingRelationshipGroups).toEqual(["work"]);
  });

  it("reports partial when multiple entities do not meet the evidence threshold", () => {
    const input = fixture({
      anchor: { ...fixture().anchor, evidence: fixture().anchor.evidence.slice(0, 1) },
    });

    const assessment = assessEntity360Formation(input);

    expect(assessment.state).toBe("partial");
    expect(assessment.evidenceCount).toBe(1);
    expect(assembleEntity360(input)).toBeNull();
  });

  it("reports formed at every policy threshold and builds a derived projection", () => {
    const input = fixture({
      coverage: policy.minimumCoverage,
      freshness: policy.minimumFreshness,
      confidence: policy.minimumConfidence,
    });

    const projection = assembleEntity360(input);

    expect(assessEntity360Formation(input).state).toBe("formed");
    expect(projection?.formation.state).toBe("formed");
    expect(projection?.entityContext.anchor.canonicalId).toBe("org_anchor");
  });

  it("reports degraded and withholds a projection when a previously formed graph is stale", () => {
    const input = fixture({ previouslyFormed: true, freshness: 0.79 });

    expect(assessEntity360Formation(input).state).toBe("degraded");
    expect(assembleEntity360(input)).toBeNull();
  });

  it("counts distinct non-anchor related canonical entities rather than relationship rows", () => {
    const related = fixture().resolvedRelatedEntities;
    const input = fixture({
      resolvedRelatedEntities: [
        related[0],
        {
          ...related[0],
          relationship: {
            relationshipType: "owns",
            relationshipGroup: "work",
            relationshipClass: "work-item",
          },
        },
        { ...related[1], canonicalId: "org_anchor" },
      ],
    });

    const assessment = assessEntity360Formation(input);

    expect(assessment.resolvedRelatedEntityCount).toBe(1);
    expect(assessment.state).toBe("forming");
  });

  it("discloses unresolved links and missing relationship groups before formation", () => {
    const input = fixture({
      resolvedRelatedEntities: fixture().resolvedRelatedEntities.slice(0, 1),
      unresolvedLinks: [{ sourceRef: "crm:contact-unknown", reason: "No canonical match" }],
    });

    const assessment = assessEntity360Formation(input);

    expect(assessment.unresolvedLinks).toEqual([
      { sourceRef: "crm:contact-unknown", reason: "No canonical match" },
    ]);
    expect(assessment.missingRelationshipGroups).toEqual(["work"]);
  });

  it("does not hide distinct unresolved reasons that originate from the same source record", () => {
    const input = fixture({
      unresolvedLinks: [
        { sourceRef: "source:unmatched-1", reason: "No canonical match" },
        { sourceRef: "source:unmatched-1", reason: "Relationship type is unknown" },
      ],
    });

    expect(assessEntity360Formation(input).unresolvedLinks).toEqual(input.unresolvedLinks);
  });

  it("withholds formation when a required relationship class is missing and discloses uncertainty", () => {
    const input = fixture({
      policy: {
        ...policy,
        requiredRelationshipClasses: ["stakeholder", "decision"],
      },
      unresolvedLinks: [{ sourceRef: "source:unknown", reason: "Relationship class is pending" }],
      uncertainties: [
        {
          code: "relationship_class_pending",
          summary: "The pending relationship cannot be classified yet.",
          sourceRefs: ["source:unknown"],
        },
      ],
    });

    const assessment = assessEntity360Formation(input);

    expect(assessment.state).toBe("partial");
    expect(assessment.requiredRelationshipClasses).toEqual(["stakeholder", "decision"]);
    expect(assessment.satisfiedRelationshipClasses).toEqual(["stakeholder", "work-item"]);
    expect(assessment.missingRelationshipClasses).toEqual(["decision"]);
    expect(assessment.uncertainties).toEqual(input.uncertainties);
    expect(assembleEntity360(input)).toBeNull();
  });

  it("forms at class thresholds and carries structured uncertainty in the derived projection", () => {
    const input = fixture({
      policy: {
        ...policy,
        requiredRelationshipClasses: ["stakeholder", "work-item"],
      },
      uncertainties: [
        {
          code: "optional_source_pending",
          summary: "An optional source is not connected.",
        },
      ],
    });

    const projection = assembleEntity360(input);

    expect(projection?.formation.state).toBe("formed");
    expect(projection?.formation.missingRelationshipClasses).toEqual([]);
    expect(projection?.entityContext.uncertainties).toEqual(input.uncertainties);
  });

  it("preserves delimiter-bearing disclosures from anchor, related, and top-level context", () => {
    const related = fixture().resolvedRelatedEntities[0];
    const input = fixture({
      anchor: {
        ...fixture().anchor,
        evidence: [{ sourceRef: "anchor:source", observedAt: "time", summary: "" }],
        provenance: [{ sourceRef: "anchor:source", observedAt: "time" }],
        unresolvedLinks: [{ sourceRef: "anchor:source", reason: "reason" }],
      },
      resolvedRelatedEntities: [
        {
          ...related,
          evidence: [{ sourceRef: "anchor", observedAt: "source:time", summary: "" }],
          provenance: [{ sourceRef: "anchor", observedAt: "source:time" }],
          unresolvedLinks: [{ sourceRef: "anchor", reason: "source:reason" }],
        },
      ],
      unresolvedLinks: [{ sourceRef: "top:level", reason: "review:needed" }],
    });

    const context = createEntityContext(input);

    expect(context.evidence).toHaveLength(2);
    expect(context.provenance).toHaveLength(2);
    expect(context.unresolvedLinks).toEqual([
      { sourceRef: "anchor:source", reason: "reason" },
      { sourceRef: "anchor", reason: "source:reason" },
      { sourceRef: "top:level", reason: "review:needed" },
    ]);
  });
});
