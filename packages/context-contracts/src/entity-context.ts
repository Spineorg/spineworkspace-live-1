import type {
  Entity360FormationInput,
  EntityContext,
  EntityContextEvidence,
  EntityContextProvenance,
  EntityContextUncertainty,
  KnownEntityRelationship,
  UnresolvedEntityLink,
} from "@spineworkspace/types";

export type {
  Entity360FormationAssessment,
  Entity360FormationInput,
  Entity360FormationPolicy,
  Entity360FormationState,
  Entity360Projection,
  EntityContext,
  EntityContextEvidence,
  EntityContextProvenance,
  EntityContextUncertainty,
  ExternalIdentity,
  KnownEntityRelationship,
  LiveEntity,
  ResolvedRelatedEntity,
  UnresolvedEntityLink,
} from "@spineworkspace/types";

function uniqueByTuple<T>(values: T[], tuple: (value: T) => string[]): T[] {
  return values.filter(
    (value, index) =>
      values.findIndex((item) => JSON.stringify(tuple(item)) === JSON.stringify(tuple(value))) ===
      index
  );
}

function uniqueRelationships(values: KnownEntityRelationship[]): KnownEntityRelationship[] {
  return values.filter(
    (value, index) =>
      values.findIndex(
        (item) =>
          item.targetEntityId === value.targetEntityId &&
          item.relationshipType === value.relationshipType &&
          item.relationshipGroup === value.relationshipGroup
      ) === index
  );
}

/** Builds the disclosure that is available regardless of Entity 360 maturity. */
export function createEntityContext(input: Entity360FormationInput): EntityContext {
  const relatedEntities = input.resolvedRelatedEntities.filter(
    (related) => related.canonicalId !== input.anchor.canonicalId
  );
  const relationshipDisclosure = relatedEntities.map((related) => ({
    targetEntityId: related.canonicalId,
    relationshipType: related.relationship.relationshipType,
    relationshipGroup: related.relationship.relationshipGroup,
    relationshipClass: related.relationship.relationshipClass,
  }));
  const evidence: EntityContextEvidence[] = [
    ...input.anchor.evidence,
    ...relatedEntities.flatMap((related) => related.evidence),
  ];
  const provenance: EntityContextProvenance[] = [
    ...input.anchor.provenance,
    ...relatedEntities.flatMap((related) => related.provenance),
  ];
  const unresolvedLinks: UnresolvedEntityLink[] = [
    ...input.anchor.unresolvedLinks,
    ...relatedEntities.flatMap((related) => related.unresolvedLinks),
    ...(input.unresolvedLinks ?? []),
  ];
  const uncertainties: EntityContextUncertainty[] = [
    ...input.anchor.uncertainties,
    ...relatedEntities.flatMap((related) => related.uncertainties),
    ...(input.uncertainties ?? []),
  ];

  return {
    anchor: input.anchor,
    resolvedRelatedEntities: relatedEntities,
    coverage: input.coverage,
    freshness: input.freshness,
    confidence: input.confidence,
    evidence: uniqueByTuple(evidence, (item) => [
      item.sourceRef,
      item.observedAt,
      item.summary ?? "",
    ]),
    provenance: uniqueByTuple(provenance, (item) => [item.sourceRef, item.observedAt]),
    knownRelationships: uniqueRelationships([
      ...input.anchor.knownRelationships,
      ...relationshipDisclosure,
    ]),
    unresolvedLinks: uniqueByTuple(unresolvedLinks, (item) => [item.sourceRef, item.reason]),
    uncertainties: uniqueByTuple(uncertainties, (item) => [
      item.code,
      item.summary,
      ...(item.sourceRefs ?? []),
    ]),
  };
}
