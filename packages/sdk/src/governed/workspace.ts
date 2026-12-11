import { pathSegment, requireValue, type GovernedTransport } from "../transport.js";
import type { ReadOptions } from "../platform-types.js";
import type {
  ContextFetchInput, ContextFetchResponse, Entity360Response, ProjectionComposeResponse,
  ProjectionProfileResponse, ProjectionQuery, WorkspaceCanvasInput, WorkspaceCanvasResponse,
  WorkspaceDiscoveryResponse,
} from "../workspace-types.js";

export interface WorkspaceEntitiesOptions {
  type?: string;
  limit?: number;
}

export interface RegisterConnectorInput {
  connector: string;
  /** @deprecated Entity types are resolved by the server; this field is ignored. */
  entityTypes?: string[];
  flowType?: "A" | "B" | "C";
}

export interface KnowledgeSearchOptions {
  q: string;
  limit?: number;
}

/**
 * Spine projections and the tenant's workspace connector view.
 *
 * These read Spine truth through the Gateway. A workbench never reaches a
 * projection store or a connector registry directly.
 */
export function createWorkspaceApi(transport: GovernedTransport) {
  return {
    /** Legacy Workflow projection, preserved for existing callers. Use compose for canonical projections. */
    projection: (department: string) =>
      transport.request<Record<string, unknown>>(
        `/api/v1/workspace/projection/${pathSegment(department, "department")}`
      ),

    discovery: (options?: ReadOptions) =>
      transport.request<WorkspaceDiscoveryResponse>("/api/v1/workspace/discovery", options),

    profile: (query: ProjectionQuery = {}, options?: ReadOptions) =>
      transport.request<ProjectionProfileResponse>("/api/v1/projections/profile", {
        query: { projection: query.projection, view: query.view }, signal: options?.signal,
      }),

    compose: (department: string, query: ProjectionQuery = {}, options?: ReadOptions) =>
      transport.request<ProjectionComposeResponse>(
        `/api/v1/projections/compose/${pathSegment(department, "department")}`,
        { query: { projection: query.projection, view: query.view }, signal: options?.signal }
      ),

    entity360: (entityId: string, query: ProjectionQuery = {}, options?: ReadOptions) =>
      transport.request<Entity360Response>(
        `/api/v1/projections/entity360/${pathSegment(entityId, "entityId")}`,
        { query: { projection: query.projection, view: query.view }, signal: options?.signal }
      ),

    canvas: (input: WorkspaceCanvasInput = {}, options?: ReadOptions) =>
      transport.request<WorkspaceCanvasResponse>("/api/v1/workspace/canvas", {
        method: "POST", signal: options?.signal,
        body: {
          op: "canvas",
          canvas: {
            viewPath: input.viewPath, projectionId: input.projectionId,
            ...(input.scope ? { scope: {
              scope: input.scope.scope,
              ...(input.scope.scope === "team" ? { teamId: input.scope.teamId } : {}),
            } } : {}),
          },
        },
      }),

    /** Canonical entities available to the authenticated tenant. */
    entities: (options: WorkspaceEntitiesOptions = {}) =>
      transport.request<Record<string, unknown>>("/api/v1/workspace/entities", {
        query: { type: options.type, limit: options.limit },
      }),

    /** Connectors activated for the authenticated tenant. */
    connectors: () =>
      transport.request<Record<string, unknown>>("/api/v1/workspace/connectors"),

    /** Register a connector through the Gateway-managed flow. */
    registerConnector: (input: RegisterConnectorInput) =>
      transport.request<Record<string, unknown>>("/api/v1/workspace/register-connector", {
        method: "POST",
        body: {
          provider: requireValue(input.connector, "connector"),
          ...(input.flowType ? { flowType: input.flowType } : {}),
        },
      }),
  };
}

/** Bounded context assembly through Gateway; request data cannot assert identity. */
export function createContextApi(transport: GovernedTransport) {
  return {
    fetch: (input: ContextFetchInput, options?: ReadOptions) =>
      transport.request<ContextFetchResponse>("/api/v1/context:fetch", {
        method: "POST", signal: options?.signal,
        body: {
          projection: { projectionId: input.projection.projectionId, viewId: input.projection.viewId },
          selection: { entityId: input.selection.entityId, entityType: input.selection.entityType },
          requestedScopes: input.requestedScopes,
          relationshipDepth: input.relationshipDepth,
          returnState: input.returnState,
          purpose: input.purpose,
          workId: input.workId,
          intendedCapability: input.intendedCapability,
          temporalScope: input.temporalScope,
        },
      }),
  };
}

/** Tenant knowledge and evidence search. */
export function createKnowledgeApi(transport: GovernedTransport) {
  return {
    search: (options: KnowledgeSearchOptions) =>
      transport.request<Record<string, unknown>>("/api/v1/knowledge/search", {
        query: { q: requireValue(options.q, "q"), limit: options.limit },
      }),
  };
}

/**
 * The semantic continuity interface.
 *
 * The Gateway validates the operation name before forwarding, so a caller
 * cannot reach a storage tool by inventing a path.
 */
export function createSpineNetworkApi(transport: GovernedTransport) {
  return {
    call: (operation: string, args: Record<string, unknown> = {}) =>
      transport.request<Record<string, unknown>>(
        `/api/v1/spine-network/${pathSegment(operation, "operation")}`,
        { method: "POST", body: { arguments: args } }
      ),
  };
}
