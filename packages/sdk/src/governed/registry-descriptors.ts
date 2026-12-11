/**
 * The capabilities this SDK release wires for headless invoke, described as the platform registry
 * describes them. The published SDK carries its own copy so it never depends on a private platform
 * package at runtime (ADR-2026-11-12-03, rule R25); registry-descriptors.test.ts fails if it drifts
 * from the unified registry catalog.
 */
export type SdkRegistryProfile = "dev" | "runtime";

export const REGISTRY_CATEGORIES = [
  "tool",
  "resource",
  "prompt",
  "connector",
  "host_connector",
  "internal_service",
  "skill",
  "workflow",
  "schema",
  "projection",
  "capability",
  "policy",
] as const;

export type RegistryCategory = (typeof REGISTRY_CATEGORIES)[number];

export interface RegisteredCapabilityDescriptor {
  id: string;
  title: string;
  profile: SdkRegistryProfile;
  category: RegistryCategory;
  requiresApproval: boolean;
  description?: string;
  riskClass?: string;
  route?: string;
}

export const SDK_REGISTERED_CAPABILITIES: readonly RegisteredCapabilityDescriptor[] = Object.freeze(
  [
    {
      id: "account.context.get",
      title: "Account 360 Context",
      description: "Resolve commercial, technical, provenance, and work context for an account.",
      profile: "runtime",
      category: "resource",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "account.portfolio.list",
      title: "Account Portfolio List",
      description: "List domain-scoped accounts hydrated from Spine projections.",
      profile: "runtime",
      category: "projection",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "account.health.get",
      title: "Customer Health & Telemetry",
      description: "Read account health score, trend, utilization, and risk posture.",
      profile: "runtime",
      category: "projection",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "account.success_plan.get",
      title: "Account Success Plan",
      description: "Read objectives, milestones, and value streams anchored to an account.",
      profile: "runtime",
      category: "resource",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "account.risks.list",
      title: "Account Risks & Signals",
      description: "List renewal, escalation, and operational risk signals across accounts.",
      profile: "runtime",
      category: "resource",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "integration.list",
      title: "Integration Manager",
      description: "List organization-scoped provider connections and installation status.",
      profile: "runtime",
      category: "connector",
      requiresApproval: false,
      riskClass: "read",
      route: "rest_adapter",
    },
    {
      id: "connector.catalog.list",
      title: "Connector & MCP Marketplace Catalog",
      description: "Discover curated connectors, AI hosts, and MCP servers.",
      profile: "runtime",
      category: "connector",
      requiresApproval: false,
      riskClass: "read",
      route: "rest_adapter",
    },
    {
      id: "capability.activate",
      title: "Capability & Connector Activation",
      description: "Register and activate an organization-scoped connector or capability.",
      profile: "runtime",
      category: "capability",
      requiresApproval: true,
      riskClass: "medium",
      route: "connector",
    },
    {
      id: "mcp.pool.list",
      title: "Tenant MCP Pool",
      description: "Inspect registered MCP servers and effective capabilities for the tenant.",
      profile: "runtime",
      category: "tool",
      requiresApproval: false,
      riskClass: "read",
      route: "mcp_pool",
    },
    {
      id: "host.connections.list",
      title: "Connected AI Hosts",
      description:
        "Inspect host-reported connector estates across ChatGPT, Claude, Cursor, Gemini.",
      profile: "runtime",
      category: "host_connector",
      requiresApproval: false,
      riskClass: "read",
      route: "rest_adapter",
    },
    {
      id: "governance.approvals.list",
      title: "Approval Inbox",
      description: "List pending Twin proposals and governed handoffs awaiting human approval.",
      profile: "runtime",
      category: "policy",
      requiresApproval: false,
      riskClass: "read",
      route: "internal_service",
    },
    {
      id: "governance.approvals.decide",
      title: "Approval Gate Decision",
      description: "Approve or reject a pending governed proposal or handoff.",
      profile: "runtime",
      category: "policy",
      requiresApproval: true,
      riskClass: "high",
      route: "internal_service",
    },
    {
      id: "twin.session.create",
      title: "Twin Session / Ask",
      description: "Query or assign the role-aware Twin grounded in tenant Business Context.",
      profile: "runtime",
      category: "workflow",
      requiresApproval: false,
      riskClass: "read",
      route: "internal_service",
    },
    {
      id: "twin.propose",
      title: "Twin Action Proposal",
      description: "Prepare a governed Twin proposal anchored on a Spine work_id.",
      profile: "runtime",
      category: "workflow",
      requiresApproval: true,
      riskClass: "medium",
      route: "internal_service",
    },
    {
      id: "knowledge.search",
      title: "Knowledge Base Search",
      description: "Search tenant knowledge documents and indexed operational artifacts.",
      profile: "runtime",
      category: "resource",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "continuity.context.get",
      title: "Operational Memory & Continuity",
      description: "Read personal and organizational continuity records.",
      profile: "runtime",
      category: "resource",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "work.items.list",
      title: "Spine Work Items",
      description: "List central Spine work items across domains.",
      profile: "runtime",
      category: "tool",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "work.items.create",
      title: "Create Spine Work Item",
      description: "Create a central Spine work item as coordination anchor.",
      profile: "runtime",
      category: "tool",
      requiresApproval: false,
      riskClass: "low",
      route: "internal_service",
    },
    {
      id: "actor.session.get",
      title: "One Auth Actor Scope",
      description:
        "Read the signed-in actor, role grants, and workspace binding as resolved by the Gateway.",
      profile: "runtime",
      category: "internal_service",
      requiresApproval: false,
      riskClass: "read",
      route: "internal_service",
    },
    {
      id: "workspace.discovery.get",
      title: "Workspace Discovery",
      description:
        "Read onboarding and workspace discovery state for connector and domain activation.",
      profile: "runtime",
      category: "resource",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "projection.profile.get",
      title: "Permitted Projection Profile",
      description: "Resolve the authorized L1 projection profile for a workbench view.",
      profile: "runtime",
      category: "projection",
      requiresApproval: false,
      riskClass: "read",
      route: "spine_plane",
    },
    {
      id: "schema.adaptive.get",
      title: "Adaptive Spine Schema State",
      description: "Inspect the current workspace Base Spine Schema v1 and adapted extensions.",
      profile: "runtime",
      category: "schema",
      requiresApproval: false,
      riskClass: "read",
      route: "internal_service",
    },
    {
      id: "schema.adaptive.propagate",
      title: "Propagate Adaptive Spine Schema",
      description: "Evolve workspace Spine schema as new connector or domain data propagates.",
      profile: "runtime",
      category: "schema",
      requiresApproval: true,
      riskClass: "medium",
      route: "internal_service",
    },
  ]
);
