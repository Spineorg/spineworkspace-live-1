import type {
  AssemblyIntent,
  AssemblyTemporalScope,
  ContextScope,
  ProjectionContext,
  ReturnState,
  SelectionContext,
} from "@spineworkspace/context-contracts";

export interface TrustedContextIdentity {
  tenantId: string;
  principalId: string;
  sessionId: string;
  workspaceId?: string;
  roles: string[];
  permissions: string[];
}

export interface AuthorizedContextFetchRequest {
  tenantId?: string;
  projection: Pick<ProjectionContext, "projectionId" | "viewId">;
  selection: Pick<SelectionContext, "entityId" | "entityType">;
  requestedScopes: ContextScope[];
  relationshipDepth: number;
  returnState: ReturnState;
  purpose?: string;
  workId?: string;
  intendedCapability?: string;
  temporalScope?: AssemblyTemporalScope;
  assemblyIntent?: AssemblyIntent;
}

const SCOPES = new Set<ContextScope>([
  "entity",
  "relationships",
  "knowledge",
  "memory",
  "evidence",
  "capabilities",
  "entity360",
  "ai_output",
]);

const ALLOWED_REQUEST_KEYS = new Set([
  "tenantId",
  "projection",
  "selection",
  "requestedScopes",
  "relationshipDepth",
  "returnState",
  "purpose",
  "workId",
  "intendedCapability",
  "temporalScope",
  "assemblyIntent",
]);

const DIRECT_ACCESS_KEYS = new Set([
  "store",
  "storage",
  "database",
  "db",
  "sql",
  "cache",
  "vector",
  "vectorStore",
  "provider",
  "providerToken",
  "credentials",
]);

const IDENTITY_KEYS = new Set([
  "principal",
  "principalId",
  "roles",
  "role",
  "permissions",
  "sessionId",
]);

export class ContextRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message = code
  ) {
    super(message);
    this.name = "ContextRequestError";
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ContextRequestError("INVALID_REQUEST", 400, "Request body must be an object");
  }
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ContextRequestError("INVALID_REQUEST", 400, `${field} is required`);
  }
  return value;
}

export function validateTrustedContextIdentity(identity: TrustedContextIdentity): void {
  requiredString(identity.tenantId, "trusted tenantId");
  requiredString(identity.principalId, "trusted principalId");
  requiredString(identity.sessionId, "trusted sessionId");
  if (!Array.isArray(identity.roles) || !Array.isArray(identity.permissions)) {
    throw new ContextRequestError("INVALID_TRUSTED_IDENTITY", 401);
  }
}

export function parseAuthorizedContextFetchRequest(
  value: unknown,
  options: { rejectIdentityFields?: boolean } = {}
): AuthorizedContextFetchRequest {
  const input = record(value);
  const keys = Object.keys(input);

  if (keys.some((key) => DIRECT_ACCESS_KEYS.has(key))) {
    throw new ContextRequestError("DIRECT_STORE_ACCESS_REJECTED", 400);
  }
  if (options.rejectIdentityFields && keys.some((key) => IDENTITY_KEYS.has(key))) {
    throw new ContextRequestError("UNTRUSTED_IDENTITY_FIELDS", 400);
  }
  const unknown = keys.filter((key) => !ALLOWED_REQUEST_KEYS.has(key) && !IDENTITY_KEYS.has(key));
  if (unknown.length) {
    throw new ContextRequestError("INVALID_REQUEST", 400, `Unknown fields: ${unknown.join(", ")}`);
  }

  const projection = record(input.projection);
  const selection = record(input.selection);
  const returnState = record(input.returnState);
  const requestedScopes = input.requestedScopes;
  if (!Array.isArray(requestedScopes) || requestedScopes.length === 0) {
    throw new ContextRequestError("INVALID_REQUEST", 400, "requestedScopes is required");
  }
  if (
    requestedScopes.some((scope) => typeof scope !== "string" || !SCOPES.has(scope as ContextScope))
  ) {
    throw new ContextRequestError(
      "INVALID_REQUEST",
      400,
      "requestedScopes contains an invalid scope"
    );
  }

  const relationshipDepth = Number(input.relationshipDepth);
  if (!Number.isInteger(relationshipDepth) || relationshipDepth < 0 || relationshipDepth > 32) {
    throw new ContextRequestError(
      "INVALID_REQUEST",
      400,
      "relationshipDepth must be an integer from 0 to 32"
    );
  }

  const temporalScope = parseTemporalScope(input.temporalScope);
  const workId = optionalBoundedString(input.workId, "workId", 240);
  const intendedCapability = optionalBoundedString(input.intendedCapability, "intendedCapability", 160);
  const explicitPurpose = optionalBoundedString(input.purpose, "purpose", 200);
  const returnPurpose =
    typeof returnState.purpose === "string"
      ? optionalBoundedString(returnState.purpose, "returnState.purpose", 200)
      : undefined;
  const purpose = explicitPurpose ?? returnPurpose ?? "context_assembly";

  const assemblyIntent: AssemblyIntent = {
    purpose,
    ...(workId ? { workId } : {}),
    ...(intendedCapability ? { intendedCapability } : {}),
    ...(temporalScope ? { temporalScope } : {}),
  };

  return {
    tenantId: input.tenantId === undefined ? undefined : requiredString(input.tenantId, "tenantId"),
    projection: {
      projectionId: requiredString(projection.projectionId, "projection.projectionId"),
      ...(projection.viewId === undefined
        ? {}
        : { viewId: requiredString(projection.viewId, "projection.viewId") }),
    },
    selection: {
      entityId: requiredString(selection.entityId, "selection.entityId"),
      ...(selection.entityType === undefined
        ? {}
        : { entityType: requiredString(selection.entityType, "selection.entityType") }),
    },
    requestedScopes: [...new Set(requestedScopes as ContextScope[])],
    relationshipDepth,
    returnState: {
      ...(returnState as ReturnState),
      route: requiredString(returnState.route, "returnState.route"),
    },
    ...(explicitPurpose ? { purpose: explicitPurpose } : {}),
    ...(workId ? { workId } : {}),
    ...(intendedCapability ? { intendedCapability } : {}),
    ...(temporalScope ? { temporalScope } : {}),
    assemblyIntent,
  };
}

function optionalBoundedString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ContextRequestError("INVALID_REQUEST", 400, `${field} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new ContextRequestError("INVALID_REQUEST", 400, `${field} exceeds ${max} characters`);
  }
  return trimmed;
}

function parseTemporalScope(value: unknown): AssemblyTemporalScope | undefined {
  if (value === undefined || value === null) return undefined;
  const scope = record(value);
  const allowed = new Set(["from", "to", "lookbackDays"]);
  const unknown = Object.keys(scope).filter((key) => !allowed.has(key));
  if (unknown.length) {
    throw new ContextRequestError(
      "INVALID_REQUEST",
      400,
      `Unknown temporalScope fields: ${unknown.join(", ")}`
    );
  }

  const parsed: AssemblyTemporalScope = {};
  if (scope.from !== undefined) {
    parsed.from = requiredIsoTimestamp(scope.from, "temporalScope.from");
  }
  if (scope.to !== undefined) {
    parsed.to = requiredIsoTimestamp(scope.to, "temporalScope.to");
  }
  if (scope.lookbackDays !== undefined) {
    const days = Number(scope.lookbackDays);
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      throw new ContextRequestError(
        "INVALID_REQUEST",
        400,
        "temporalScope.lookbackDays must be an integer from 0 to 3650"
      );
    }
    parsed.lookbackDays = days;
  }
  if (parsed.from && parsed.to && Date.parse(parsed.from) > Date.parse(parsed.to)) {
    throw new ContextRequestError(
      "INVALID_REQUEST",
      400,
      "temporalScope.from must be before temporalScope.to"
    );
  }
  return parsed;
}

function requiredIsoTimestamp(value: unknown, field: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new ContextRequestError("INVALID_REQUEST", 400, `${field} must be an ISO timestamp`);
  }
  return new Date(value).toISOString();
}
