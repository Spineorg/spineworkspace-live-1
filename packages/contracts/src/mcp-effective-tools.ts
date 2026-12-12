/**
 * MCP effective tools — what one caller may use from their organization's MCP
 * Pool (ADR-2026-11-17-02). Supersedes the static per-tenant configs in
 * tenant-mcp-pool.ts for authorization; those stay until their consumers move.
 *
 * MCP infrastructure is shared; every tenant organization's pool is isolated.
 * A caller's effective tools are
 *
 *   Tenant Pool ∩ Workspace Scope ∩ User Role ∩ Granted Permissions ∩ Host Authorization ∩ Policy
 *
 * - Tenant Pool ∩ Workspace Scope: the caller-scoped `mcp-pool-projection.v1`
 *   (projectAuthorizedMcpPoolEntry: authorized active instances, an active
 *   approved workspace grant, verified discovery, tools the grant allows).
 * - User Role and Granted Permissions: the verified membership role and One
 *   Access permissions (`mcp:tools:read`, `mcp:tools:invoke`).
 * - Host Authorization: a first-party host (Workbench, Twin, Platform Console)
 *   or an active OAuth client of this tenant holding the `mcp:tools` scope
 *   (`oauth_clients`: Claude, ChatGPT, Cursor and other AI hosts or API clients).
 * - Pool state: a suspended organization pool admits nothing.
 * - Policy: the tenant's per-tool policy. A tool without one is treated as a
 *   write that needs approval.
 *
 * The caller must be built from verified authentication and membership records,
 * never from request parameters. Nothing here executes a tool: a write that
 * needs approval is executed only after Governance (Hermes) confirms the
 * approval server-side.
 */
import { z } from "zod";
import { mcpPoolProjectionSchema } from "./mcp-provisioning";

export const MCP_MEMBER_ROLES = ["owner", "admin", "member", "integrator", "viewer"] as const;
export type McpMemberRole = (typeof MCP_MEMBER_ROLES)[number];

/** One Access permissions for MCP tools. */
export const MCP_TOOL_PERMISSIONS = {
  read: "mcp:tools:read",
  invoke: "mcp:tools:invoke",
} as const;

const text = z.string().trim().min(1).max(240);
const instant = z.string().datetime({ offset: true });
const toolName = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/);
/** Same pattern as the MCP registry's connected-host ids. */
export const mcpHostId = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/);

export const mcpToolRiskSchema = z.enum(["read", "write", "destructive"]);
export type McpToolRisk = z.infer<typeof mcpToolRiskSchema>;

export const tenantMcpToolPolicySchema = z
  .object({
    version: z.literal("tenant-mcp-tool-policy.v1"),
    tenantId: text,
    instanceId: text,
    tool: toolName,
    risk: mcpToolRiskSchema,
    approval: z.enum(["none", "required"]),
    roles: z.array(z.enum(MCP_MEMBER_ROLES)).min(1).max(5),
    /** Hosts allowed to call this tool; null means every host the tenant has authorized. */
    hosts: z.array(mcpHostId).min(1).max(20).nullable(),
    state: z.enum(["active", "blocked"]),
    updatedBy: text,
    updatedAt: instant,
  })
  .strict()
  .superRefine((policy, context) => {
    if (policy.risk === "destructive" && policy.approval !== "required")
      context.addIssue({ code: "custom", message: "destructive_tools_require_approval" });
    if (policy.risk !== "read" && policy.roles.includes("viewer"))
      context.addIssue({ code: "custom", message: "viewers_cannot_run_writes" });
  });
export type TenantMcpToolPolicy = z.infer<typeof tenantMcpToolPolicySchema>;

/** Platform-owned clients that never need an OAuth registration. */
export const FIRST_PARTY_MCP_HOSTS = ["workbench", "twin", "platform-console"] as const;
/** OAuth scope an AI host or API client needs before it can see any MCP tool. */
export const MCP_HOST_SCOPE = "mcp:tools";

export const tenantMcpHostSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("first_party"), hostId: z.enum(FIRST_PARTY_MCP_HOSTS) }).strict(),
  z
    .object({
      kind: z.literal("oauth_client"),
      /** oauth_clients.client_id */
      hostId: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/),
      tenantId: text,
      active: z.boolean(),
      scopes: z.array(z.string().max(200)).max(100),
    })
    .strict(),
]);
export type TenantMcpHost = z.infer<typeof tenantMcpHostSchema>;

export const tenantMcpPoolStateSchema = z
  .object({
    version: z.literal("tenant-mcp-pool.v1"),
    tenantId: text,
    state: z.enum(["active", "suspended"]),
  })
  .strict();
export type TenantMcpPoolState = z.infer<typeof tenantMcpPoolStateSchema>;

/** Built only from a verified session, membership record and One Access grant. */
export interface VerifiedMcpCaller {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  role: McpMemberRole;
  permissions: readonly string[];
  hostId: string;
}

export type McpToolDenialReason =
  | "projection_invalid"
  | "pool_not_active"
  | "tenant_mismatch"
  | "workspace_mismatch"
  | "principal_mismatch"
  | "host_not_authorized"
  | "host_not_permitted_for_tool"
  | "policy_blocked"
  | "role_not_permitted"
  | "permission_missing";

export interface EffectiveMcpTool {
  instanceId: string;
  grantId: string;
  tool: string;
  schemaHash: string;
  risk: McpToolRisk;
  approvalRequired: boolean;
  policy: "tenant" | "default";
}

export interface EffectiveMcpToolSet {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  hostId: string;
  tools: EffectiveMcpTool[];
  denied: { instanceId: string | null; tool: string | null; reason: McpToolDenialReason }[];
}

/** No tenant policy yet: a write that needs approval, open to non-viewer roles. */
const DEFAULT_POLICY = {
  risk: "write" as const,
  approval: "required" as const,
  roles: ["owner", "admin", "member", "integrator"] as McpMemberRole[],
  hosts: null,
  state: "active" as const,
};

function parsedList<T>(schema: z.ZodType<T>, items: readonly unknown[]): T[] {
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export interface EffectiveMcpToolInputs {
  /** The tenant's pool record. */
  pool: unknown;
  /** The caller-scoped `mcp-pool-projection.v1`. */
  projection: unknown;
  /** The calling host, resolved from the verified token (OAuth client) or the first-party surface. */
  host: unknown;
  /** The tenant's tool policies. Other tenants' records are ignored. */
  policies?: readonly unknown[];
}

export function effectiveMcpTools(
  inputs: EffectiveMcpToolInputs,
  caller: VerifiedMcpCaller
): EffectiveMcpToolSet {
  const result: EffectiveMcpToolSet = {
    tenantId: caller.tenantId,
    workspaceId: caller.workspaceId,
    principalId: caller.principalId,
    hostId: caller.hostId,
    tools: [],
    denied: [],
  };
  const deny = (
    reason: McpToolDenialReason,
    instanceId: string | null = null,
    tool: string | null = null
  ) => {
    result.denied.push({ instanceId, tool, reason });
  };

  const pool = tenantMcpPoolStateSchema.safeParse(inputs.pool);
  if (!pool.success || pool.data.tenantId !== caller.tenantId || pool.data.state !== "active") {
    deny("pool_not_active");
    return result;
  }
  const projection = mcpPoolProjectionSchema.safeParse(inputs.projection);
  if (!projection.success) {
    deny("projection_invalid");
    return result;
  }
  // Tenant Pool ∩ Workspace Scope: the projection must be this caller's own.
  if (projection.data.tenantId !== caller.tenantId) {
    deny("tenant_mismatch");
    return result;
  }
  if (projection.data.workspaceId !== caller.workspaceId) {
    deny("workspace_mismatch");
    return result;
  }
  if (projection.data.principalId !== caller.principalId) {
    deny("principal_mismatch");
    return result;
  }

  // Host Authorization: a first-party host, or this tenant's active OAuth client with the MCP scope.
  const host = tenantMcpHostSchema.safeParse(inputs.host);
  const hostAuthorized =
    host.success &&
    host.data.hostId === caller.hostId &&
    (host.data.kind === "first_party" ||
      (host.data.tenantId === caller.tenantId &&
        host.data.active &&
        host.data.scopes.includes(MCP_HOST_SCOPE)));
  if (!hostAuthorized) {
    deny("host_not_authorized");
    return result;
  }

  // Only this tenant's policies count; another tenant's records are ignored.
  const policies = parsedList(tenantMcpToolPolicySchema, inputs.policies ?? []).filter(
    (policy) => policy.tenantId === caller.tenantId
  );
  const role = MCP_MEMBER_ROLES.includes(caller.role) ? caller.role : null;

  for (const entry of projection.data.entries) {
    for (const tool of entry.tools) {
      const own = policies.find(
        (policy) => policy.instanceId === entry.instanceId && policy.tool === tool.name
      );
      const policy = own ?? DEFAULT_POLICY;
      if (policy.state === "blocked") {
        deny("policy_blocked", entry.instanceId, tool.name);
        continue;
      }
      if (policy.hosts && !policy.hosts.includes(caller.hostId)) {
        deny("host_not_permitted_for_tool", entry.instanceId, tool.name);
        continue;
      }
      if (!role || !policy.roles.includes(role)) {
        deny("role_not_permitted", entry.instanceId, tool.name);
        continue;
      }
      const permission =
        policy.risk === "read" ? MCP_TOOL_PERMISSIONS.read : MCP_TOOL_PERMISSIONS.invoke;
      if (!caller.permissions.includes(permission)) {
        deny("permission_missing", entry.instanceId, tool.name);
        continue;
      }
      result.tools.push({
        instanceId: entry.instanceId,
        grantId: entry.grantId,
        tool: tool.name,
        schemaHash: tool.schemaHash,
        risk: policy.risk,
        approvalRequired: policy.risk === "destructive" || policy.approval === "required",
        policy: own ? "tenant" : "default",
      });
    }
  }
  return result;
}

export type McpToolCallDecision =
  | { decision: "execute"; tool: EffectiveMcpTool }
  /** The tool needs approval and none was offered: create a governed proposal. */
  | { decision: "approval_required"; tool: EffectiveMcpTool }
  /** An approval was offered: Governance must confirm it for this exact call before execution. */
  | { decision: "verify_approval"; tool: EffectiveMcpTool; approvalReference: string }
  | { decision: "deny"; reason: "tool_not_in_effective_set" };

/**
 * Decide one call against the caller's effective tool set. Calling a tool that is
 * not in the set is denied whatever the host asks for, and an offered approval
 * reference is never trusted on its own.
 */
export function decideMcpToolCall(
  effective: EffectiveMcpToolSet,
  call: { instanceId: string; tool: string; approvalReference?: string | null }
): McpToolCallDecision {
  const tool = effective.tools.find(
    (item) => item.instanceId === call.instanceId && item.tool === call.tool
  );
  if (!tool) return { decision: "deny", reason: "tool_not_in_effective_set" };
  if (!tool.approvalRequired) return { decision: "execute", tool };
  const reference = typeof call.approvalReference === "string" ? call.approvalReference.trim() : "";
  if (!reference || reference.length > 500) return { decision: "approval_required", tool };
  return { decision: "verify_approval", tool, approvalReference: reference };
}
