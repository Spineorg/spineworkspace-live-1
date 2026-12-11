import { ApiError } from "../errors.js";
import type { GovernedTransport, JsonBody } from "../transport.js";
import type { SpineWorkspace } from "../platform-client.js";
import {
  SDK_REGISTERED_CAPABILITIES,
  type RegisteredCapabilityDescriptor,
  type SdkRegistryProfile,
} from "./registry-descriptors.js";

export {
  REGISTRY_CATEGORIES,
  SDK_REGISTERED_CAPABILITIES,
  type RegisteredCapabilityDescriptor,
  type RegistryCategory,
  type SdkRegistryProfile,
} from "./registry-descriptors.js";

/** Registry capabilities with headless invoke wiring in this SDK release. */
export const SDK_INVOKE_CAPABILITY_IDS = [
  "account.context.get",
  "account.portfolio.list",
  "account.health.get",
  "account.success_plan.get",
  "account.risks.list",
  "integration.list",
  "connector.catalog.list",
  "capability.activate",
  "mcp.pool.list",
  "host.connections.list",
  "governance.approvals.list",
  "governance.approvals.decide",
  "twin.session.create",
  "twin.propose",
  "knowledge.search",
  "continuity.context.get",
  "work.items.list",
  "work.items.create",
  "actor.session.get",
  "workspace.discovery.get",
  "projection.profile.get",
  "schema.adaptive.get",
  "schema.adaptive.propagate",
] as const;

const INVOKE_IDS = new Set<string>(SDK_INVOKE_CAPABILITY_IDS);

type GatewayDiscoverResponse = {
  capabilities?: RegisteredCapabilityDescriptor[];
};

function filterDescriptors(
  capabilities: RegisteredCapabilityDescriptor[],
  filter: { profile?: SdkRegistryProfile; category?: RegisteredCapabilityDescriptor["category"] }
) {
  return capabilities.filter((cap) => {
    if (filter.profile && cap.profile !== filter.profile) return false;
    if (filter.category && cap.category !== filter.category) return false;
    return true;
  });
}

function localDiscover(filter: {
  profile?: SdkRegistryProfile;
  category?: RegisteredCapabilityDescriptor["category"];
} = {}) {
  return filterDescriptors([...SDK_REGISTERED_CAPABILITIES], filter);
}

export function createRegistryApi(client: SpineWorkspace, transport: GovernedTransport) {
  return {
    discover: async (
      filter: { profile?: SdkRegistryProfile; category?: RegisteredCapabilityDescriptor["category"] } = {}
    ): Promise<RegisteredCapabilityDescriptor[]> => {
      try {
        const response = await transport.request<GatewayDiscoverResponse>(
          "/api/v1/registry/discover",
          {
            method: "POST",
            body: {
              ...(filter.profile ? { profile: filter.profile } : {}),
              ...(filter.category ? { category: filter.category } : {}),
            },
          }
        );
        const remote = response.capabilities ?? [];
        if (remote.length > 0) return filterDescriptors(remote, filter);
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          (error.status !== 404 && error.status !== 503 && error.status !== 501)
        ) {
          throw error;
        }
      }
      return localDiscover(filter);
    },

    invoke: async <T = unknown>(capabilityId: string, input: Record<string, unknown> = {}): Promise<T> => {
      switch (capabilityId) {
        case "account.context.get":
        case "account.health.get":
        case "account.success_plan.get": {
          const accountId = String(input.accountId ?? input.entityId ?? "");
          if (!accountId) throw new Error(`${capabilityId} requires input.accountId`);
          return (await client.workspace.entity360(accountId)) as T;
        }
        case "account.portfolio.list":
        case "account.risks.list": {
          const department = String(input.department ?? "account-success");
          return (await client.workspace.compose(department)) as T;
        }
        case "integration.list":
          return (await client.integrations.list()) as T;
        case "connector.catalog.list":
          return (await client.connectors.catalog()) as T;
        case "capability.activate":
          return (await client.workspace.registerConnector({
            connector: String(input.connector ?? input.provider ?? ""),
          })) as T;
        case "mcp.pool.list":
          return (await client.mcp.pool()) as T;
        case "host.connections.list":
          return (await client.integrations.hostEstate()) as T;
        case "governance.approvals.list":
          return (await transport.request<T>("/api/v1/govern/approvals"));
        case "governance.approvals.decide": {
          const planId = String(input.planId ?? input.packageId ?? input.handoffId ?? "");
          if (!planId) throw new Error("governance.approvals.decide requires input.planId or input.packageId");
          const reason = typeof input.reason === "string" ? input.reason : undefined;
          if (input.decision === "reject") {
            if (input.planId != null && String(input.planId).trim()) {
              return (await client.capability.cancel(planId)) as T;
            }
            return (await client.execution.reject(planId, reason)) as T;
          }
          if (input.planId != null && String(input.planId).trim()) {
            return (await client.capability.approve(planId)) as T;
          }
          return (await client.execution.approve(planId, reason)) as T;
        }
        case "twin.session.create":
          return (await client.twin.ask({
            query: String(input.query ?? input.question ?? "Summarize current workspace context"),
            ...(typeof input.accountId === "string" ? { accountId: input.accountId } : {}),
          })) as T;
        case "twin.propose":
          return (await client.twin.propose(String(input.workId ?? input.work_id ?? ""))) as T;
        case "knowledge.search":
          return (await client.knowledge.search({
            q: String(input.q ?? input.query ?? ""),
            limit: typeof input.limit === "number" ? input.limit : undefined,
          })) as T;
        case "continuity.context.get":
          return (await client.continuity.status()) as T;
        case "work.items.list":
          return (await client.work.list()) as T;
        case "work.items.create":
          return (await client.work.create({
            title: String(input.title ?? ""),
            objective: typeof input.objective === "string" ? input.objective : undefined,
          })) as T;
        case "actor.session.get":
          return (await client.session.actor()) as T;
        case "workspace.discovery.get":
          return (await client.workspace.discovery()) as T;
        case "projection.profile.get":
          return (await client.workspace.profile({
            projection: typeof input.projection === "string" ? input.projection : undefined,
            view: typeof input.view === "string" ? input.view : undefined,
          })) as T;
        case "schema.adaptive.get":
          return (await transport.request("/api/v1/onboarding/schema", {
            query: { provision: "base" },
          })) as T;
        case "schema.adaptive.propagate":
          return (await transport.request("/api/v1/onboarding/schema", {
            method: "POST",
            body: {
              action: "propagate",
              propagation: (input.propagation ?? input) as JsonBody,
            },
          })) as T;
        default: {
          if (!INVOKE_IDS.has(capabilityId)) {
            throw new ApiError(
              `Unknown registry capability: ${capabilityId}`,
              404,
              "registry_capability_unknown"
            );
          }
          const descriptor = SDK_REGISTERED_CAPABILITIES.find((c) => c.id === capabilityId);
          if (descriptor?.requiresApproval) {
            return (await client.capability.prepare(capabilityId, input as JsonBody)) as T;
          }
          throw new ApiError(
            `Registry capability ${capabilityId} is not wired for headless invoke.`,
            501,
            "registry_invoke_unwired"
          );
        }
      }
    },
  };
}