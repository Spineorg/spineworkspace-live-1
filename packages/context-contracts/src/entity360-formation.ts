import type {
  Entity360FormationAssessment,
  Entity360FormationInput,
  Entity360FormationPolicy,
  Entity360Projection,
} from "@spineworkspace/types";

import { createEntityContext } from "./entity-context";

export type { Entity360FormationInput };

const DEFAULT_POLICY = {
  minimumResolvedRelatedEntities: 2,
  requiredRelationshipGroups: [] as string[],
  requiredRelationshipClasses: [] as string[],
  minimumEvidenceCount: 1,
  minimumCoverage: 0,
  minimumFreshness: 0,
  minimumConfidence: 0,
};

type ResolvedFormationPolicy = Required<Omit<Entity360FormationPolicy, "version">> & {
  version: string;
};

function resolvePolicy(policy: Entity360FormationPolicy): ResolvedFormationPolicy {
  return {
    ...DEFAULT_POLICY,
    ...policy,
    minimumResolvedRelatedEntities: Math.max(
      DEFAULT_POLICY.minimumResolvedRelatedEntities,
      policy.minimumResolvedRelatedEntities ?? DEFAULT_POLICY.minimumResolvedRelatedEntities
    ),
    requiredRelationshipGroups:
      policy.requiredRelationshipGroups ?? DEFAULT_POLICY.requiredRelationshipGroups,
    requiredRelationshipClasses:
      policy.requiredRelationshipClasses ?? DEFAULT_POLICY.requiredRelationshipClasses,
  };
}

function distinctResolvedRelatedEntityIds(input: Entity360FormationInput): string[] {
  return [
    ...new Set(
      input.resolvedRelatedEntities
        .map((related) => related.canonicalId)
        .filter((entityId) => entityId !== input.anchor.canonicalId)
    ),
  ];
}

function hasMetProjectionThresholds(
  assessment: Omit<Entity360FormationAssessment, "state">,
  policy: ResolvedFormationPolicy
): boolean {
  return (
    assessment.resolvedRelatedEntityCount >= policy.minimumResolvedRelatedEntities &&
    assessment.missingRelationshipGroups.length === 0 &&
    assessment.missingRelationshipClasses.length === 0 &&
    assessment.evidenceCount >= policy.minimumEvidenceCount &&
    assessment.coverage >= policy.minimumCoverage &&
    assessment.freshness >= policy.minimumFreshness &&
    assessment.confidence >= policy.minimumConfidence
  );
}

/** Assesses whether the truthful live context is mature enough for an Entity 360. */
export function assessEntity360Formation(
  input: Entity360FormationInput
): Entity360FormationAssessment {
  const policy = resolvePolicy(input.policy);
  const entityContext = createEntityContext(input);
  const resolvedRelatedEntityCount = distinctResolvedRelatedEntityIds(input).length;
  const satisfiedRelationshipGroups = [
    ...new Set(
      entityContext.resolvedRelatedEntities
        .map((related) => related.relationship.relationshipGroup)
        .filter((group): group is string => Boolean(group))
    ),
  ];
  const missingRelationshipGroups = policy.requiredRelationshipGroups.filter(
    (group) => !satisfiedRelationshipGroups.includes(group)
  );
  const satisfiedRelationshipClasses = [
    ...new Set(
      entityContext.resolvedRelatedEntities.map((related) => related.relationship.relationshipClass)
    ),
  ];
  const missingRelationshipClasses = policy.requiredRelationshipClasses.filter(
    (relationshipClass) => !satisfiedRelationshipClasses.includes(relationshipClass)
  );
  const assessment = {
    anchorEntityId: input.anchor.canonicalId,
    resolvedRelatedEntityCount,
    requiredRelationshipGroups: [...policy.requiredRelationshipGroups],
    satisfiedRelationshipGroups,
    missingRelationshipGroups,
    requiredRelationshipClasses: [...policy.requiredRelationshipClasses],
    satisfiedRelationshipClasses,
    missingRelationshipClasses,
    unresolvedLinks: entityContext.unresolvedLinks,
    uncertainties: entityContext.uncertainties,
    coverage: entityContext.coverage,
    freshness: entityContext.freshness,
    confidence: entityContext.confidence,
    evidenceCount: entityContext.evidence.length,
    evaluatedAt: input.evaluatedAt,
    policyVersion: policy.version,
  };

  if (input.previouslyFormed && !hasMetProjectionThresholds(assessment, policy)) {
    return { ...assessment, state: "degraded" };
  }

  if (resolvedRelatedEntityCount === 0) {
    return { ...assessment, state: "not_formed" };
  }

  if (resolvedRelatedEntityCount < policy.minimumResolvedRelatedEntities) {
    return { ...assessment, state: "forming" };
  }

  return {
    ...assessment,
    state: hasMetProjectionThresholds(assessment, policy) ? "formed" : "partial",
  };
}

/**
 * Produces the optional derived projection only after all formation policy
 * requirements are met. Consumers must use EntityContext when this is null.
 */
export function assembleEntity360(input: Entity360FormationInput): Entity360Projection | null {
  const formation = assessEntity360Formation(input);

  if (formation.state !== "formed") {
    return null;
  }

  return {
    entityContext: createEntityContext(input),
    formation,
  };
}

/** Short alias for consumers that compose a policy assessment directly. */
export const assess = assessEntity360Formation;
