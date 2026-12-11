import { createExecutionApi } from "./governed/execution.js";
import {
  createConnectorsApi,
  createContinuityApi,
  createMcpApi,
} from "./governed/ecosystem.js";
import { createIntegrationsApi } from "./governed/integrations.js";
import { createRegistryApi } from "./governed/registry.js";
import { createSessionApi } from "./governed/session.js";
import { createTwinApi } from "./governed/twin.js";
import { createWorkApi } from "./governed/work.js";
import {
  createKnowledgeApi,
  createContextApi,
  createSpineNetworkApi,
  createWorkspaceApi,
} from "./governed/workspace.js";
import type {
  ApprovedCapabilityPlan,
  CapabilityManifest,
  ConnectedEcosystemResponse,
  SpineWorkspaceClientConfig,
  PlatformCatalogue,
  PlatformEndpointsQuery,
  PlatformEndpointsResponse,
  PlatformPackagesResponse,
  PlatformServicesResponse,
  PendingCapabilityPlansQuery,
  PreparedCapabilityPlan,
} from "./platform-types.js";
import type { Marketplace } from "./marketplace-types.js";
import { createTransport, pathSegment, requireValue, type JsonBody } from "./transport.js";

/**
 * Browser- and server-safe client for the governed Workbench API.
 *
 * It never accepts a provider endpoint, connection id, asserted identity, or
 * direct execute instruction. The Gateway derives identity from the session,
 * resolves a server-owned capability manifest, prepares an immutable plan,
 * and performs a side effect only when the user explicitly approves it.
 *
 * Every method here maps to a published operation in the Platform contract.
 * `pnpm run check:platform-contract` fails the build if that stops being true.
 */
export class SpineWorkspace {
  readonly capability: {
    resolve: () => Promise<CapabilityManifest>;
    prepare: (capabilityId: string, input: JsonBody) => Promise<PreparedCapabilityPlan>;
    approve: (planId: string) => Promise<ApprovedCapabilityPlan>;
    cancel: (planId: string) => Promise<Record<string, unknown>>;
    pending: (query: PendingCapabilityPlansQuery) => Promise<Record<string, unknown>>;
  };

  /** Alias kept for natural plural call sites. */
  readonly capabilities: SpineWorkspace["capability"];

  readonly workbench: {
    connectedEcosystem: () => Promise<ConnectedEcosystemResponse>;
  };

  /** One Access session and execution authority. */
  readonly session: ReturnType<typeof createSessionApi>;
  /** The Work record every workbench and Twin anchors on. */
  readonly work: ReturnType<typeof createWorkApi>;
  /** Twin: ask, plan, propose, hand off. Twin never executes. */
  readonly twin: ReturnType<typeof createTwinApi>;
  /** Governed execution of Twin proposals, with approval and verification. */
  readonly execution: ReturnType<typeof createExecutionApi>;
  readonly connectors: ReturnType<typeof createConnectorsApi>;
  readonly integrations: ReturnType<typeof createIntegrationsApi>;
  readonly workspace: ReturnType<typeof createWorkspaceApi>;
  readonly context: ReturnType<typeof createContextApi>;
  readonly knowledge: ReturnType<typeof createKnowledgeApi>;
  readonly spineNetwork: ReturnType<typeof createSpineNetworkApi>;
  readonly mcp: ReturnType<typeof createMcpApi>;
  readonly continuity: ReturnType<typeof createContinuityApi>;
  /** Unified MCP Registry discovery and capability-level invocation (`spine.invoke`). */
  readonly registry: ReturnType<typeof createRegistryApi>;
  readonly invoke: ReturnType<typeof createRegistryApi>["invoke"];

  /**
   * The published marketplace: external apps and how each connects, AI hosts, third-party MCP servers, and what
   * Spine itself offers. Public and read-only; a listing is never a connection.
   */
  readonly marketplace: () => Promise<Marketplace>;

  /** Read-only, unauthenticated discovery of the public Gateway contract. */
  readonly platform: {
    catalogue: () => Promise<PlatformCatalogue>;
    packages: () => Promise<PlatformPackagesResponse>;
    services: () => Promise<PlatformServicesResponse>;
    endpoints: (query?: PlatformEndpointsQuery) => Promise<PlatformEndpointsResponse>;
    openApi: () => Promise<Record<string, unknown>>;
  };

  constructor(config: SpineWorkspaceClientConfig) {
    const transport = createTransport(config);

    this.capability = {
      resolve: () =>
        transport.request<CapabilityManifest>("/api/v1/workbench/capabilities/resolve", {
          method: "POST",
        }),
      prepare: (capabilityId, input) =>
        transport.request<PreparedCapabilityPlan>(
          `/api/v1/workbench/capabilities/${pathSegment(capabilityId, "capabilityId")}/invoke`,
          { method: "POST", body: { input } }
        ),
      approve: (planId) =>
        transport.request<ApprovedCapabilityPlan>(
          `/api/v1/workbench/capability-plans/${pathSegment(planId, "planId")}/approve`,
          { method: "POST", body: { confirmation: "approve" } }
        ),
      cancel: (planId) =>
        transport.request<Record<string, unknown>>(
          `/api/v1/workbench/capability-plans/${pathSegment(planId, "planId")}/cancel`,
          { method: "POST", body: { confirmation: "cancel" } }
        ),
      pending: async (query) =>
        transport.request<Record<string, unknown>>("/api/v1/workbench/capability-plans", {
          query: {
            capabilityId: requireValue(query?.capabilityId, "capabilityId"),
            viewId: requireValue(query?.viewId, "viewId"),
            entityId: query?.entityId === undefined ? undefined : requireValue(query.entityId, "entityId"),
            cursor: query?.cursor === undefined ? undefined : requireValue(query.cursor, "cursor"),
          },
        }),
    };
    this.capabilities = this.capability;
    this.workbench = {
      connectedEcosystem: () =>
        transport.request<ConnectedEcosystemResponse>("/api/v1/workbench/connected-ecosystem"),
    };
    this.session = createSessionApi(transport);
    this.work = createWorkApi(transport);
    this.twin = createTwinApi(transport);
    this.execution = createExecutionApi(transport);
    this.connectors = createConnectorsApi(transport);
    this.integrations = createIntegrationsApi(transport);
    this.workspace = createWorkspaceApi(transport);
    this.context = createContextApi(transport);
    this.knowledge = createKnowledgeApi(transport);
    this.spineNetwork = createSpineNetworkApi(transport);
    this.mcp = createMcpApi(transport);
    this.continuity = createContinuityApi(transport);
    this.registry = createRegistryApi(this, transport);
    this.invoke = this.registry.invoke;
    this.marketplace = async () =>
      (await transport.requestPublic<{ marketplace: Marketplace }>("/api/v1/connectors/catalog")).marketplace;
    this.platform = {
      catalogue: () => transport.requestPublic<PlatformCatalogue>("/api/v1/platform"),
      packages: () => transport.requestPublic<PlatformPackagesResponse>("/api/v1/platform/packages"),
      services: () => transport.requestPublic<PlatformServicesResponse>("/api/v1/platform/services"),
      endpoints: (query = {}) =>
        transport.requestPublic<PlatformEndpointsResponse>(
          withQuery("/api/v1/platform/endpoints", query)
        ),
      openApi: () => transport.requestPublic<Record<string, unknown>>("/api/v1/platform/openapi.json"),
    };
  }
}

function withQuery(path: string, query: PlatformEndpointsQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `${path}?${serialized}` : path;
}

export function createPlatformClient(config: SpineWorkspaceClientConfig): SpineWorkspace {
  return new SpineWorkspace(config);
}
