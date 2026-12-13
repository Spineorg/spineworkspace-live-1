import type { Entity360FormationAssessment, Entity360Projection } from "@spineworkspace/types";
import type { FreshnessSummary, PolicySnapshot } from "@spineworkspace/context-contracts";
import type { LastFormedEntity360Snapshot } from "./context-plan.js";

export interface Entity360GateResult {
  entity360: Entity360Projection | null;
  degradedFreshness?: NonNullable<FreshnessSummary["degradedEntity360"]>;
}

/** A degraded projection is safe only when its provenance is freshness-accounted. */
export function hasCompleteStoredProvenanceFreshness(
  snapshot: LastFormedEntity360Snapshot
): boolean {
  const context = snapshot.projection.entityContext;
  const provenance = [
    ...context.anchor.provenance,
    ...context.resolvedRelatedEntities.flatMap((entity) => entity.provenance),
    ...context.provenance,
  ];
  return provenance.every((item) =>
    snapshot.freshness.sources.some(
      (source) => source.sourceRef === item.sourceRef && source.observedAt === item.observedAt
    )
  );
}

/** Applies the normative maturity and degraded-last-formed disclosure rules. */
export function gateEntity360(
  formation: Entity360FormationAssessment,
  formedProjection: Entity360Projection | null,
  lastFormedSnapshot: LastFormedEntity360Snapshot | null,
  policy: PolicySnapshot,
  now: Date
): Entity360GateResult {
  if (formation.state === "formed") {
    return { entity360: formedProjection };
  }

  if (formation.state !== "degraded") {
    return { entity360: null };
  }

  if (
    !policy.allowDegradedEntity360 ||
    !lastFormedSnapshot ||
    !hasCompleteStoredProvenanceFreshness(lastFormedSnapshot)
  ) {
    return { entity360: null, degradedFreshness: { returned: false } };
  }

  return {
    entity360: lastFormedSnapshot.projection,
    degradedFreshness: {
      returned: true,
      lastFormedAt: lastFormedSnapshot.formedAt,
      snapshotAgeSeconds: Math.max(
        0,
        Math.floor((now.getTime() - Date.parse(lastFormedSnapshot.formedAt)) / 1000)
      ),
      expiresAt: lastFormedSnapshot.expiresAt,
      storedFreshness: lastFormedSnapshot.freshness,
    },
  };
}
