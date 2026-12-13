import {
  mcpDiscoveryEvidenceSchema,
  mcpProvisioningReadModelSchema,
  mcpServerInstanceSchema,
  mcpWorkspaceGrantSchema,
  projectAuthorizedMcpPoolEntry,
  provisioningBindingProjectionSchema,
  type McpProvisioningReadModel,
  type McpInventorySnapshot,
  type ProvisioningBindingProjection,
  type ProvisioningFactState,
  type ProvisioningLifecycleFact,
} from "@spineworkspace/contracts";
import { mcpSchemaHash } from "./mcp-discovery";

type InventoryItem = McpInventorySnapshot["items"][number];
type WorkspaceScope = { tenantId: string; workspaceId: string; actorId: string };
export interface McpInstanceMetadata {
  registry_resource_id?: string | null;
  owner_scope?: string | null;
  owner_target_id?: string | null;
  transport?: string | null;
  configuration_ref?: string | null;
  credential_reference?: string | null;
  authorization_state?: string | null;
  instance_version?: number | null;
  audit_reference?: string | null;
  created_by?: string | null;
  protocol_version?: string | null;
  reviewed_by?: string | null;
}

const REGISTRY_SOURCE = "gateway.mcp_inventory_registry";
const DISCOVERY_SOURCE = "gateway.mcp_inventory_discovery";
const REVIEW_SOURCE = "gateway.mcp_inventory_review";
const EXECUTION_UNAVAILABLE = "dynamic_endpoint_adapter_unavailable";

function fact(
  dimension: ProvisioningLifecycleFact["dimension"],
  state: ProvisioningFactState,
  source: string | null,
  observedAt: string | null,
  reason: string | null = null
): ProvisioningLifecycleFact {
  return { dimension, state, source, observedAt, reason };
}

function discoveredState(item: InventoryItem): ProvisioningFactState {
  if (item.state === "revoked") return "revoked";
  if (item.state === "stale") return "stale";
  if (item.state === "failed") return "failed";
  if (["discovered", "active", "paused"].includes(item.state)) return "confirmed";
  return "pending";
}

function discoveredReason(item: InventoryItem): string | null {
  if (item.state === "revoked") return "mcp_binding_revoked";
  if (item.state === "failed") return item.lastError ?? "mcp_discovery_failed";
  return null;
}

/**
 * Projects the existing MCP inventory state machine. A reviewed snapshot can
 * verify inventory, but cannot become executable while the runtime adapter is
 * explicitly unavailable.
 */
export function projectMcpInventoryProvisioning(
  item: InventoryItem,
  scope: WorkspaceScope
): ProvisioningBindingProjection {
  const discovered = discoveredState(item);
  const reason = discoveredReason(item);
  const reviewed =
    item.reviewedHash !== null &&
    item.reviewedHash === item.snapshotHash &&
    ["active", "paused"].includes(item.state);
  const authorizationState: ProvisioningFactState =
    item.state === "revoked"
      ? "revoked"
      : item.state === "stale"
        ? "stale"
        : reviewed
          ? "confirmed"
          : "pending";

  return provisioningBindingProjectionSchema.parse({
    version: "provisioning-binding.v1",
    bindingId: item.serverId,
    bindingVersion: item.revision,
    resourceId: `mcp:${item.serverId}`,
    resourceKind: "mcp",
    provisioner: "mcp_inventory",
    authority: {
      scope: "workspace",
      targetId: scope.workspaceId,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      principalId: scope.actorId,
      environmentId: null,
    },
    workflowState:
      item.state === "active"
        ? "active"
        : item.state === "paused"
          ? "suspended"
          : item.state === "revoked"
            ? "revoked"
            : item.state === "failed"
              ? "failed"
              : item.state === "discovered" || item.state === "stale"
                ? "awaiting_authorization"
                : "activating",
    facts: [
      fact("registered", "confirmed", REGISTRY_SOURCE, item.updatedAt),
      fact("configured", "confirmed", REGISTRY_SOURCE, item.updatedAt),
      authorizationState === "confirmed"
        ? fact("authorized", "confirmed", REVIEW_SOURCE, item.updatedAt)
        : fact(
            "authorized",
            authorizationState,
            authorizationState === "stale" ? REVIEW_SOURCE : null,
            authorizationState === "stale" ? item.updatedAt : null,
            authorizationState === "revoked" ? "mcp_binding_revoked" : null
          ),
      discovered === "confirmed"
        ? fact("connected", "confirmed", DISCOVERY_SOURCE, item.updatedAt)
        : fact(
            "connected",
            discovered,
            discovered === "stale" ? DISCOVERY_SOURCE : null,
            discovered === "stale" ? item.updatedAt : null,
            reason
          ),
      discovered === "failed"
        ? fact("healthy", "failed", null, null, reason)
        : discovered === "stale"
          ? fact("healthy", "stale", DISCOVERY_SOURCE, item.updatedAt)
          : fact("healthy", "not_reported", null, null),
      item.state === "revoked"
        ? fact("executable", "revoked", null, null, "mcp_binding_revoked")
        : fact("executable", "unavailable", null, null, EXECUTION_UNAVAILABLE),
      reviewed
        ? fact("verified", "confirmed", REVIEW_SOURCE, item.updatedAt)
        : item.state === "revoked"
          ? fact("verified", "revoked", null, null, "mcp_binding_revoked")
          : item.state === "stale"
            ? fact("verified", "stale", REVIEW_SOURCE, item.updatedAt)
            : discovered === "failed"
              ? fact("verified", "failed", null, null, reason)
              : fact("verified", "pending", null, null),
    ],
    auditReference: `mcp-inventory:${item.serverId}:revision:${item.revision}`,
    updatedAt: item.updatedAt,
  });
}

export async function projectMcpProvisioningReadModel(
  item: InventoryItem,
  scope: WorkspaceScope,
  metadata: McpInstanceMetadata
): Promise<McpProvisioningReadModel> {
  const ownerScope = metadata.owner_scope ?? "organization";
  const ownerTargetId =
    metadata.owner_target_id ?? (ownerScope === "organization" ? scope.tenantId : null);
  const authorizationState = ["authorized", "expired", "revoked"].includes(
    metadata.authorization_state ?? ""
  )
    ? (metadata.authorization_state as "authorized" | "expired" | "revoked")
    : "pending";
  const transport = metadata.transport ?? "streamable_http";
  const lifecycleState =
    item.state === "revoked" || authorizationState === "revoked"
      ? "revoked"
      : item.state === "failed"
        ? "failed"
        : item.state === "paused"
          ? "suspended"
          : item.state === "active" && authorizationState === "authorized"
            ? "active"
            : ["queued", "discovering", "discovered", "active"].includes(item.state)
              ? "testing"
              : "configured";
  const instance = mcpServerInstanceSchema.parse({
    version: "mcp-server-instance.v1",
    instanceId: item.serverId,
    registryResourceId: metadata.registry_resource_id ?? null,
    owner: {
      scope: ownerScope,
      targetId: ownerTargetId,
      tenantId: ownerScope === "platform" ? null : scope.tenantId,
      principalId: metadata.created_by ?? scope.actorId,
    },
    transport,
    endpoint: transport === "stdio" ? null : item.url,
    configurationRef:
      metadata.configuration_ref ?? `gateway:mcp-server:${item.serverId}:configuration`,
    credentialReference: metadata.credential_reference ?? null,
    authorizationState,
    lifecycleState,
    instanceVersion: metadata.instance_version ?? 1,
    auditReference:
      metadata.audit_reference ?? `gateway:mcp-server:${item.serverId}:instance-version:1`,
    updatedAt: item.updatedAt,
  });

  const reviewed =
    item.reviewedHash !== null &&
    item.reviewedHash === item.snapshotHash &&
    ["active", "paused"].includes(item.state);
  const grantState =
    item.state === "active"
      ? "active"
      : item.state === "paused"
        ? "suspended"
        : item.state === "revoked"
          ? "revoked"
          : "pending";
  const workspaceGrant = mcpWorkspaceGrantSchema.parse({
    version: "mcp-workspace-grant.v1",
    grantId: `mcp-grant:${scope.tenantId}:${scope.workspaceId}:${item.serverId}`,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    instanceId: item.serverId,
    state: grantState,
    allowedTools: reviewed ? item.tools.map((tool) => tool.name) : [],
    policyReference: "gateway:mcp-inventory:reviewed-snapshot",
    grantVersion: item.revision,
    approvedBy: reviewed ? (metadata.reviewed_by ?? null) : null,
    evidenceReference: reviewed && item.reviewedHash ? `mcp-review:${item.reviewedHash}` : null,
    updatedAt: item.updatedAt,
  });

  const discovery =
    item.snapshotHash && metadata.protocol_version
      ? mcpDiscoveryEvidenceSchema.parse({
          version: "mcp-discovery-evidence.v1",
          instanceId: item.serverId,
          protocolVersion: metadata.protocol_version,
          tools: await Promise.all(
            item.tools.map(async (tool) => ({
              name: tool.name,
              schemaHash: await mcpSchemaHash(tool.inputSchema),
            }))
          ),
          resources: await Promise.all(
            item.resources.map(async (resource) => ({
              uri: resource.uri,
              metadataHash: await mcpSchemaHash(resource),
            }))
          ),
          prompts: await Promise.all(
            item.prompts.map(async (prompt) => ({
              name: prompt.name,
              schemaHash: await mcpSchemaHash(prompt),
            }))
          ),
          snapshotHash: item.snapshotHash,
          state:
            item.state === "stale"
              ? "stale"
              : item.state === "revoked"
                ? "revoked"
                : item.state === "failed"
                  ? "failed"
                  : "verified",
          source: `gateway:mcp-inventory:${item.serverId}:snapshot:${item.snapshotHash}`,
          observedAt: item.updatedAt,
          reason:
            item.state === "failed" || item.state === "revoked"
              ? (item.lastError ?? `mcp_discovery_${item.state}`)
              : null,
        })
      : null;
  const poolEntry = discovery
    ? projectAuthorizedMcpPoolEntry(instance, workspaceGrant, discovery, {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
      })
    : null;
  return mcpProvisioningReadModelSchema.parse({
    version: "mcp-provisioning-read-model.v1",
    instance,
    workspaceGrant,
    discovery,
    poolEntry,
    executionStatus: poolEntry
      ? "dynamic_endpoint_adapter_unavailable"
      : instance.authorizationState !== "authorized"
        ? "blocked_instance_authorization"
        : workspaceGrant.state !== "active"
          ? "blocked_workspace_grant"
          : "blocked_discovery_evidence",
  });
}
