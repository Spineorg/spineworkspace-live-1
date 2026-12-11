/** Types returned by the public, governed Workbench capability API. */

export type CapabilityCategory = "crm" | "communication" | "productivity" | "project";
export type CapabilityRisk = "medium" | "high";

export interface ActiveWorkbenchContext {
  contextId: string;
  route: string;
  viewId: string;
  entityType?: string;
  entityId?: string;
  entityName?: string;
}

export interface CapabilityInputField {
  name: string;
  label: string;
  type: "text" | "email" | "textarea" | "datetime" | "select";
  required: boolean;
  multiple?: boolean;
  options?: string[];
}

/** A server-owned capability safe to render in a Workbench. */
export interface WorkbenchCapability {
  id: string;
  title: string;
  description: string;
  provider: string;
  category: CapabilityCategory;
  requiresApproval: true;
  risk: CapabilityRisk;
  inputFields: readonly CapabilityInputField[];
}

export interface CapabilityManifest {
  activeContext: ActiveWorkbenchContext;
  capabilities: readonly WorkbenchCapability[];
}

export interface CapabilityPlan {
  id: string;
  status: "pending_approval";
  capabilityId: string;
  title: string;
  provider: string;
  risk: CapabilityRisk;
  review: Record<string, unknown>;
  context: Omit<ActiveWorkbenchContext, "entityName">;
  expiresAt: string;
}

export interface PreparedCapabilityPlan {
  status: "pending_approval";
  plan: CapabilityPlan;
}

/** Selectors must match the caller's current, server-owned work context. */
export interface PendingCapabilityPlansQuery {
  capabilityId: string;
  viewId: string;
  entityId?: string;
  cursor?: string;
}

export interface ApprovedCapabilityPlan {
  status: "executed";
  planId: string;
  result: Record<string, unknown>;
}

export interface ConnectedEcosystemResponse {
  version: "connected-ecosystem-evidence.v1";
  generatedAt: string;
  activation: {
    source: "bootstrap" | "tenant_spine_config";
    configVersion: string;
    routeCount: number;
  };
  routes: ReadonlyArray<{
    capabilityId: string;
    provider: string;
    contribution: string;
    capabilities: readonly string[];
    path: readonly string[];
    health: { state: "active" | "connected"; source: "tenant_integration_registry" };
  }>;
  integrations: ReadonlyArray<{
    provider: string;
    activatedCapabilityIds: readonly string[];
    health: "active" | "connected";
  }>;
  activeWorkContext:
    | {
        state: "active";
        contextId: string;
        route: string;
        viewId: string;
        entity?: { id: string; type: string };
      }
    | { state: "none" }
    | { state: "unavailable" };
}

/** Read-only discovery response served by the public Platform API catalogue. */
export interface PlatformCatalogue {
  version: "spineworkspace-platform-catalog.v1";
  contractVersion: string;
  apiVersion: "v1";
  gateway: {
    origin: string;
    directServiceAccess: "disabled";
    description: string;
  };
  resources: {
    packages: string;
    services: string;
    endpoints: string;
    openapi: string;
  };
  operationCount: number;
  audiences: readonly string[];
  stabilityTiers: readonly string[];
  events: readonly string[];
  mcpTools: readonly string[];
}

export interface PublicPlatformPackage {
  name: "@spineworkspace/sdk" | "@spineworkspace/spine-schema";
  version: string;
  description: string;
  install: string;
  access: "public";
}

export interface PlatformServiceDescriptor {
  id: string;
  name: string;
  description: string;
  access: "gateway_only" | "oauth_resource_server" | "webhook_ingress";
  endpointGroups: readonly string[];
}

export interface PlatformEndpointDescriptor {
  id: string;
  serviceId: string;
  methods: readonly ("GET" | "POST" | "DELETE")[];
  path: string;
  authentication: "none" | "bearer" | "oauth" | "signature";
  governance: "read_only" | "gateway_enforced" | "approval_required";
  summary: string;
}

export interface PlatformPackagesResponse {
  version: "spineworkspace-platform-catalog.v1";
  contractVersion: string;
  packages: readonly PublicPlatformPackage[];
}

export interface PlatformServicesResponse {
  version: "spineworkspace-platform-catalog.v1";
  contractVersion: string;
  services: readonly PlatformServiceDescriptor[];
  notice: string;
}

export type PlatformStability = "stable" | "additive" | "deprecated" | "retired";
export type PlatformBehaviorKind = "sync" | "async" | "stream" | "webhook";

/**
 * The async command contract. Present only when `behavior.kind` is `async` or
 * `stream`. It names the acceptance response, the operation id field, the
 * status retrieval, the cancellation limits and the verified terminal states.
 */
export interface PlatformOperationAsync {
  acceptance: { status: number; operationIdField: string; schema?: string };
  status: { method: string; path: string; operationIdParam: string };
  stream: { method: string; path: string; mediaType: string } | null;
  cancellation: { supported: boolean; method?: string; path?: string; limits: string };
  terminalStates: readonly string[];
  verificationStates?: readonly string[];
}

/** One published operation, as served by `platform.endpoints()`. */
export interface PlatformOperationContract {
  operationId: string;
  serviceId: string;
  audience: string;
  stability: PlatformStability;
  method: "GET" | "POST" | "DELETE";
  path: string;
  summary: string;
  description?: string;
  access: {
    authentication: "none" | "bearer" | "oauth" | "signature";
    tenantScoped: boolean;
    permissions?: readonly string[];
    notes?: string;
  };
  request: {
    pathParams?: Record<string, unknown>;
    query?: Record<string, unknown>;
    requiredQuery?: readonly string[];
    body?: Record<string, unknown>;
    contentType?: string;
  };
  response: {
    success: { status: number; schema: string };
    errors: readonly { status: number; code: string; description?: string }[];
  };
  behavior: {
    kind: PlatformBehaviorKind;
    sideEffects: "none" | "read" | "write" | "external";
    idempotency?: string;
    approval?: "none" | "required" | "auto_read";
    notes?: string;
  };
  async?: PlatformOperationAsync;
  compatibility: {
    since: string;
    deprecatedAt: string | null;
    replacedBy: string | null;
    breakingChangePolicy: string;
  };
  evidence: {
    owner: string;
    readback: string;
    projection: string;
    handlerVerified: true;
  };
  sdk: { namespace: string; method: string } | null;
}

export interface PlatformEndpointsResponse {
  version: "spineworkspace-platform-catalog.v1";
  contractVersion: string;
  operationCount: number;
  totalOperationCount: number;
  operations: readonly PlatformOperationContract[];
  /** Compact descriptor list. Kept for callers written against 1.1.0. */
  endpoints: readonly PlatformEndpointDescriptor[];
}

export interface PlatformEndpointsQuery {
  operationId?: string;
  audience?: string;
  service?: string;
  stability?: PlatformStability;
}

export type AccessTokenProvider = () =>
  | string
  | null
  | undefined
  | Promise<string | null | undefined>;

/** One coherent identity/selection snapshot for a single Gateway request. */
export interface RequestContext {
  readonly accessToken: string | null | undefined;
  /** Selection hint only. The Gateway must verify an active membership. */
  readonly requestedTenantId?: string | null;
  /** Expected current workspace; a mismatch must fail, never select or authorize it. */
  readonly expectedWorkspaceId?: string | null;
}

/** Capture selected tenant and workspace before awaiting token refresh; never cache a token here. */
export type RequestContextProvider = () => RequestContext | Promise<RequestContext>;

export interface ReadOptions {
  /** Cancel stale reads when the signed-in user, workspace, or selection changes. */
  signal?: AbortSignal;
}

export interface SpineWorkspaceClientConfig {
  /** Absolute URL of the SpineWorkspace Gateway; no service URLs are exposed. */
  baseUrl: string;
  /** Supplies a short-lived Gateway-verifiable user JWT. Mutually exclusive with getRequestContext. */
  getAccessToken?: AccessTokenProvider;
  /** Supplies token, tenant selection and expected workspace together. The Gateway remains the authority. */
  getRequestContext?: RequestContextProvider;
  /** Optional fetch implementation for server runtimes and tests. */
  fetch?: typeof globalThis.fetch;
  /** Defaults to `include` to support the Gateway's authenticated browser flow. */
  credentials?: "omit" | "same-origin" | "include";
}
