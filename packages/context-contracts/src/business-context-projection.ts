import type { JsonValue } from "./active-context";

export type ProjectionConsumerMode = "application" | "canvas" | "twin";
export type ContextProjectionStatus = "ready" | "partial" | "stale" | "unavailable";

/**
 * Caller-controlled projection selection. Identity, tenant, role, workspace and
 * policy are deliberately absent; the Gateway supplies those separately from
 * verified server-side authority.
 */
export interface BusinessContextProjectionRequest {
  entityId: string;
  projectionId: string;
  projectionVersion?: string;
  viewId: string;
  mode: ProjectionConsumerMode;
  asOf?: string;
}

export interface ProjectionEvidenceReference {
  evidenceId: string;
  sourceRef: string;
  observedAt: string;
  fieldPaths: string[];
}

export interface AuthorizedProjectionCapability {
  capabilityId: string;
  requiresApproval: boolean;
  reason: string;
}

export interface ProjectionBlock {
  blockId: string;
  title: string;
  entityId: string;
  fields: Record<string, JsonValue>;
  evidenceIds: string[];
}

export interface ProjectionFreshnessMetadata {
  state: "fresh" | "stale" | "unknown";
  asOf: string;
  staleAfter?: string;
  invalidatedAt?: string;
  sourceRefs: string[];
}

export interface BusinessContextProjectionResult {
  entityId: string;
  projectionId: string;
  projectionVersion: string;
  viewId: string;
  mode: ProjectionConsumerMode;
  asOf: string;
  status: ContextProjectionStatus;
  blocks: ProjectionBlock[];
  evidence: ProjectionEvidenceReference[];
  availableActions: AuthorizedProjectionCapability[];
  freshness: ProjectionFreshnessMetadata;
  policyVersion: string;
}

/** Verified by One Access/Gateway and never hydrated from request body claims. */
export interface ProjectionAuthorityContext {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  roles: string[];
  permissions: string[];
  policyVersion: string;
  /** Empty means no entity is visible, never all entities. */
  permittedEntityIds: string[];
  /** Dot paths or `*`; denied paths always win. */
  allowedFieldPaths: string[];
  deniedFieldPaths: string[];
}

export interface DomainProjectionBlockDefinition {
  blockId: string;
  title: string;
  fieldPaths: string[];
  requiredPermissions?: string[];
}

export interface DomainProjectionDefinition {
  id: string;
  entityType: string;
  version: string;
  blocks: DomainProjectionBlockDefinition[];
  capabilities: string[];
}

export interface CanonicalProjectionEntity {
  tenantId: string;
  entityId: string;
  entityType: string;
  fields: Record<string, JsonValue>;
  evidence: ProjectionEvidenceReference[];
  observedAt: string;
  staleAfter?: string;
  invalidatedAt?: string;
}
