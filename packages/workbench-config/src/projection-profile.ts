import { composeWorkMenu } from "./work-packages";
import type {
  ProjectionContextLimits,
  ProjectionDimensions,
  ResolvedProjectionProfile,
  ResolvedProjectionProfileStatus,
} from "./types";

export const MAX_PROJECTION_CONTEXT_LIMITS: Readonly<ProjectionContextLimits> = {
  maxEntities: 100,
  maxRelationships: 500,
  relationshipDepth: 3,
  maxFields: 50,
  maxContextBytes: 262_144,
};

export function boundProjectionContextLimits(
  requested: ProjectionContextLimits
): ProjectionContextLimits {
  return {
    maxEntities: boundInteger(requested.maxEntities, MAX_PROJECTION_CONTEXT_LIMITS.maxEntities),
    maxRelationships: boundInteger(
      requested.maxRelationships,
      MAX_PROJECTION_CONTEXT_LIMITS.maxRelationships
    ),
    relationshipDepth: boundInteger(
      requested.relationshipDepth,
      MAX_PROJECTION_CONTEXT_LIMITS.relationshipDepth
    ),
    maxFields: boundInteger(requested.maxFields, MAX_PROJECTION_CONTEXT_LIMITS.maxFields),
    maxContextBytes: boundInteger(
      requested.maxContextBytes,
      MAX_PROJECTION_CONTEXT_LIMITS.maxContextBytes
    ),
  };
}

export function createEmptyProjectionProfile(
  status: ResolvedProjectionProfileStatus,
  dimensions: ProjectionDimensions,
  contextLimits: ProjectionContextLimits,
  projectionId: ResolvedProjectionProfile["projectionId"] = null
): ResolvedProjectionProfile {
  return {
    status,
    projectionId,
    dimensions,
    navigation: { common: [], work: [], ecosystem: [], platform: [] },
    selectedView: null,
    fieldVisibility: [],
    contextLimits,
    capabilities: [],
    skills: [],
    agents: [],
    workflows: [],
    pipelines: [],
    interactionPolicy: {
      placement: "contextual",
      globalSticky: false,
      twinState: "silent",
      controls: [],
    },
    // No authorized domain projection ⇒ Work is Base Work only.
    workMenu: composeWorkMenu({ domain: null, roleIds: dimensions.roleIds ?? [], departmentIds: [], permittedViews: [] }),
  };
}

function boundInteger(value: number, maximum: number): number {
  if (!Number.isFinite(value)) return maximum;
  return Math.max(0, Math.min(Math.floor(value), maximum));
}
