import type {
  AuthorizedProjectionCapability,
  BusinessContextProjectionRequest,
  BusinessContextProjectionResult,
  CanonicalProjectionEntity,
  DomainProjectionDefinition,
  JsonValue,
  ProjectionAuthorityContext,
  ProjectionEvidenceReference,
} from "@spineworkspace/context-contracts";

export class ContextProjectionDeniedError extends Error {
  readonly code:
    | "PROJECTION_NOT_AUTHORIZED"
    | "ENTITY_NOT_AUTHORIZED"
    | "TENANT_SCOPE_MISMATCH"
    | "ENTITY_TYPE_MISMATCH";

  constructor(code: ContextProjectionDeniedError["code"], message: string) {
    super(message);
    this.name = "ContextProjectionDeniedError";
    this.code = code;
  }
}

export interface ComposeGovernedContextProjectionInput {
  request: BusinessContextProjectionRequest;
  authority: ProjectionAuthorityContext;
  definition: DomainProjectionDefinition;
  entity: CanonicalProjectionEntity;
  now?: Date;
}

function pathMatches(rule: string, path: string): boolean {
  return (
    rule === "*" || rule === path || path.startsWith(`${rule}.`) || rule.startsWith(`${path}.`)
  );
}

function fieldAllowed(path: string, authority: ProjectionAuthorityContext): boolean {
  if (authority.deniedFieldPaths.some((rule) => pathMatches(rule, path))) return false;
  return authority.allowedFieldPaths.some((rule) => pathMatches(rule, path));
}

function readPath(fields: Record<string, JsonValue>, path: string): JsonValue | undefined {
  let value: JsonValue | undefined = fields;
  for (const segment of path.split(".")) {
    if (!value || Array.isArray(value) || typeof value !== "object") return undefined;
    value = value[segment];
  }
  return value;
}

function permissionMatches(grant: string, requested: string): boolean {
  return (
    grant === "*" ||
    grant === requested ||
    (grant.endsWith(".*") && requested.startsWith(grant.slice(0, -1)))
  );
}

function hasPermission(authority: ProjectionAuthorityContext, permission: string): boolean {
  return authority.permissions.some((grant) => permissionMatches(grant, permission));
}

function capabilityActions(
  definition: DomainProjectionDefinition,
  authority: ProjectionAuthorityContext
): AuthorizedProjectionCapability[] {
  return definition.capabilities
    .filter((capabilityId) => hasPermission(authority, capabilityId))
    .map((capabilityId) => ({
      capabilityId,
      requiresApproval: !capabilityId.endsWith(".read"),
      reason: "permitted_by_verified_projection_authority",
    }));
}

function relevantEvidence(
  evidence: readonly ProjectionEvidenceReference[],
  disclosedPaths: Set<string>
): ProjectionEvidenceReference[] {
  return evidence
    .map((item) => ({
      ...item,
      fieldPaths: item.fieldPaths.filter((path) => disclosedPaths.has(path)),
    }))
    .filter((item) => item.fieldPaths.length > 0);
}

export function composeGovernedContextProjection(
  input: ComposeGovernedContextProjectionInput
): BusinessContextProjectionResult {
  const { request, authority, definition, entity } = input;
  const now = input.now ?? new Date();
  const asOf = request.asOf ?? now.toISOString();

  if (request.projectionId !== definition.id) {
    throw new ContextProjectionDeniedError(
      "PROJECTION_NOT_AUTHORIZED",
      "requested projection does not match the server-resolved definition"
    );
  }
  if (entity.tenantId !== authority.tenantId) {
    throw new ContextProjectionDeniedError(
      "TENANT_SCOPE_MISMATCH",
      "canonical entity is outside the verified tenant scope"
    );
  }
  if (
    !authority.permittedEntityIds.includes(entity.entityId) ||
    request.entityId !== entity.entityId
  ) {
    throw new ContextProjectionDeniedError(
      "ENTITY_NOT_AUTHORIZED",
      "canonical entity is outside the verified entity scope"
    );
  }
  if (entity.entityType !== definition.entityType) {
    throw new ContextProjectionDeniedError(
      "ENTITY_TYPE_MISMATCH",
      "canonical entity type does not match the projection definition"
    );
  }

  const disclosedPaths = new Set<string>();
  const blocks = definition.blocks.flatMap((block) => {
    if (
      (block.requiredPermissions ?? []).some((permission) => !hasPermission(authority, permission))
    ) {
      return [];
    }
    const fields: Record<string, JsonValue> = {};
    const blockPaths = new Set<string>();
    for (const path of block.fieldPaths) {
      if (!fieldAllowed(path, authority)) continue;
      const value = readPath(entity.fields, path);
      if (value === undefined) continue;
      fields[path] = value;
      disclosedPaths.add(path);
      blockPaths.add(path);
    }
    if (Object.keys(fields).length === 0) return [];
    return [
      {
        blockId: block.blockId,
        title: block.title,
        entityId: entity.entityId,
        fields,
        evidenceIds: entity.evidence
          .filter((item) => item.fieldPaths.some((path) => blockPaths.has(path)))
          .map((item) => item.evidenceId),
      },
    ];
  });

  const evidence = relevantEvidence(entity.evidence, disclosedPaths);
  const invalidatedMs = entity.invalidatedAt ? Date.parse(entity.invalidatedAt) : Number.NaN;
  const observedMs = Date.parse(entity.observedAt);
  const staleAfterMs = entity.staleAfter ? Date.parse(entity.staleAfter) : Number.NaN;
  const stale =
    (Number.isFinite(invalidatedMs) && invalidatedMs > observedMs) ||
    (Number.isFinite(staleAfterMs) && now.getTime() > staleAfterMs);
  const freshnessState = stale ? "stale" : Number.isFinite(observedMs) ? "fresh" : "unknown";

  return {
    entityId: entity.entityId,
    projectionId: definition.id,
    projectionVersion: request.projectionVersion ?? definition.version,
    viewId: request.viewId,
    mode: request.mode,
    asOf,
    status:
      blocks.length === 0
        ? "unavailable"
        : stale
          ? "stale"
          : evidence.length === 0
            ? "partial"
            : "ready",
    blocks,
    evidence,
    availableActions: capabilityActions(definition, authority),
    freshness: {
      state: freshnessState,
      asOf: entity.observedAt,
      ...(entity.staleAfter ? { staleAfter: entity.staleAfter } : {}),
      ...(entity.invalidatedAt ? { invalidatedAt: entity.invalidatedAt } : {}),
      sourceRefs: [...new Set(evidence.map((item) => item.sourceRef))].sort(),
    },
    policyVersion: authority.policyVersion,
  };
}
