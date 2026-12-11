import type { DomainWorkbenchDefinition } from "../types";

/** Platform & Administration (D13) — the internal-facing domain: tenants, workspaces, grants and pool health. */
export const platformAdministrationWorkbench: DomainWorkbenchDefinition = {
  manifest: {
    id: "platform-administration",
    title: "Platform & Administration Workbench",
    subdomain: "admin-workbench.spineworkspace.com",
    icon: "shield",
    color: { hex: "#64748B", cssVar: "--iw-platform-admin" },
    canonicalDepartmentKey: "PLATFORM",
    internal: true,
    description: "Tenants, workspaces, access grants, MCP pool state and entitlement readiness for the operator.",
  },
  views: [
    {
      id: "platform-tenants",
      label: "Tenants & Workspaces",
      path: "/tenants",
      kind: "table",
      entity: "workspace",
      description: "Every tenant and workspace with plan, region, member count and current state.",
      componentRef: "platform.tenants",
      componentExport: "PlatformTenants",
      importPath: "@spineworkspace/workbenches/platform-administration",
      requiredPermissions: ["platform.tenant.read"],
      roleRules: ["operator", "platform-owner"],
    },
    {
      id: "platform-grants",
      label: "Access & Grants",
      path: "/grants",
      kind: "board",
      entity: "access_grant",
      description: "Who may do what, where the grant came from, and what is waiting to be approved.",
      componentRef: "platform.grants",
      componentExport: "PlatformGrants",
      importPath: "@spineworkspace/workbenches/platform-administration",
      requiredPermissions: ["platform.grant.read"],
      roleRules: ["operator", "platform-owner"],
    },
  ],
  entities: [
    {
      type: "workspace",
      label: "Workspace",
      pluralLabel: "Workspaces",
      primaryField: "name",
      statusField: "state",
      ownerField: "owner_id",
      fields: [
        { id: "name", label: "Workspace", type: "string" },
        { id: "tenant_id", label: "Tenant", type: "reference", referenceEntity: "workspace" },
        { id: "plan", label: "Plan", type: "enum", enumValues: ["trial", "standard", "enterprise"] },
        { id: "region", label: "Region", type: "string" },
        { id: "state", label: "State", type: "enum", enumValues: ["active", "suspended", "archived"] },
      ],
    },
    {
      type: "access_grant",
      label: "Access grant",
      pluralLabel: "Access grants",
      primaryField: "capability_id",
      statusField: "state",
      ownerField: "granted_by",
      fields: [
        { id: "capability_id", label: "Capability", type: "string" },
        { id: "scope", label: "Scope", type: "enum", enumValues: ["platform", "tenant", "workspace", "user"] },
        { id: "state", label: "State", type: "enum", enumValues: ["allowed", "denied", "pending"] },
        { id: "granted_by", label: "Granted by", type: "string" },
      ],
    },
  ],
  kpis: [
    { id: "active_workspaces", label: "Active workspaces", unit: "count", source: "platform.workspace", trendDirection: "neutral" },
    { id: "pending_grants", label: "Pending grants", unit: "count", source: "platform.access_grant", trendDirection: "down_is_good" },
    { id: "pool_health", label: "MCP pool health", unit: "percentage", source: "platform.mcp_pool", trendDirection: "up_is_good" },
  ],
  signals: [
    {
      id: "platform.grant_pending",
      label: "Grant awaiting approval",
      severity: "medium",
      source: "platform.access_grant",
      description: "A capability grant has been requested and not decided.",
      autoTriage: false,
    },
  ],
  capabilities: [
    {
      id: "platform.workspace.suspend",
      label: "Suspend workspace",
      description: "Marks a workspace suspended; access stops at the next request.",
      plane: "tool",
      governancePolicy: "approval_required",
    },
    {
      id: "platform.grant.decide",
      label: "Decide access grant",
      description: "Approves or denies a pending grant with an audit reason.",
      plane: "tool",
      governancePolicy: "approval_required",
    },
  ],
  roles: [
    { roleId: "platform-owner", label: "Platform owner", permissions: ["platform.tenant.read", "platform.grant.read", "platform.write"], defaultViews: ["platform-tenants", "platform-grants"] },
    { roleId: "operator", label: "Operator", permissions: ["platform.tenant.read", "platform.grant.read"], defaultViews: ["platform-tenants"] },
  ],
  twins: [
    {
      id: "platform-twin",
      label: "Platform Twin",
      description: "Explains estate and access state from the Platform's own contracts; never executes an operator action.",
      model: "governed-router",
      autonomy: "supervised",
      skills: ["platform.estate.explain", "platform.access.trace"],
    },
  ],
  workflows: [
    {
      id: "platform.grant_review",
      label: "Grant review",
      description: "Routes a pending grant to the platform owner for a decision.",
      trigger: "signal",
      capabilityRef: "platform.grant.decide",
      governancePolicy: "approval_required",
    },
  ],
};
