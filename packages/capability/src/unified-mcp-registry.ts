/**
 * Unified MCP Registry & Capability Runtime Contract (Phase 3.3).
 *
 * The MCP Registry is the central capability discovery and resolution layer for
 * both the Platform UI and every Human Workbench, separating:
 *   - Profile 1 ("dev"): internal engineering MCPs, Dev MCP, CI, secret refs
 *   - Profile 2 ("runtime"): customer capability catalog, org MCP Pool, business
 *     connectors, marketplaces, and AI host connectors
 *
 * Adaptive Spine defines what the organization knows; the MCP Registry defines
 * what the organization can access and do; the Capability Runtime executes it.
 */

import type { CapabilityRoute, RiskClass } from "./contracts";

export type RegistryProfile = "dev" | "runtime";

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

export type RegistryTransportRoute = CapabilityRoute | "internal_service" | "rest_adapter" | "workflow";

export interface UnifiedRegistryEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly profile: RegistryProfile;
  readonly category: RegistryCategory;
  readonly route: RegistryTransportRoute;
  readonly riskClass: RiskClass;
  readonly requiresApproval: boolean;
  /** Adaptive Spine entity types that unlock or enrich this capability. */
  readonly requiredEntityTypes: readonly string[];
  /** Domains where this capability applies ("*" = universal / platform-wide). */
  readonly domains: readonly string[];
  /** Optional provider or MCP service binding behind the runtime. */
  readonly runtimeTarget: string;
  /** Whether a baseline organization receives this entry out of the box. */
  readonly baselineEnabled: boolean;
  /** Allowed caller roles when restricted ("*" = all authenticated members). */
  readonly allowedRoles: readonly string[];
}

export interface RegistryDiscoveryQuery {
  profile?: RegistryProfile;
  category?: RegistryCategory;
  domain?: string;
  /** Adaptive Spine entity types currently present in the tenant schema. */
  activeEntityTypes?: readonly string[];
  /** Activated connector slugs for the organization. */
  activatedConnectors?: readonly string[];
  role?: string;
  includeBaselineOnly?: boolean;
}

export interface RegistryResolution {
  readonly found: boolean;
  readonly entry?: UnifiedRegistryEntry;
  readonly authorized: boolean;
  readonly reason?: string;
  readonly route?: RegistryTransportRoute;
}

export const UNIFIED_MCP_REGISTRY_CATALOG: readonly UnifiedRegistryEntry[] = Object.freeze([
  // ── Profile 2: Runtime — Account & Domain Workbench Capabilities ─────────
  {
    id: "account.context.get",
    title: "Account 360 Context",
    description: "Resolve commercial, technical, provenance, and work context for an account.",
    profile: "runtime",
    category: "resource",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["account"],
    domains: ["customer-success", "sales", "customer-support", "legal"],
    runtimeTarget: "services/spine+services/context-fetch",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "account.portfolio.list",
    title: "Account Portfolio List",
    description: "List domain-scoped accounts hydrated from Spine projections.",
    profile: "runtime",
    category: "projection",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["account"],
    domains: ["customer-success", "sales", "executive"],
    runtimeTarget: "services/projection",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "account.health.get",
    title: "Customer Health & Telemetry",
    description: "Read account health score, trend, utilization, and risk posture.",
    profile: "runtime",
    category: "projection",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["account", "signal"],
    domains: ["customer-success", "customer-support", "executive"],
    runtimeTarget: "services/projection+services/signals",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "account.success_plan.get",
    title: "Account Success Plan",
    description: "Read objectives, milestones, and value streams anchored to an account.",
    profile: "runtime",
    category: "resource",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["account", "work_item"],
    domains: ["customer-success"],
    runtimeTarget: "services/spine",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "account.risks.list",
    title: "Account Risks & Signals",
    description: "List renewal, escalation, and operational risk signals across accounts.",
    profile: "runtime",
    category: "resource",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["account", "signal"],
    domains: ["customer-success", "sales", "executive", "legal"],
    runtimeTarget: "services/signals",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },

  // ── Profile 2: Runtime — Platform Configuration, Marketplace & MCP Pool ──
  {
    id: "integration.list",
    title: "Integration Manager",
    description: "List organization-scoped provider connections and installation status.",
    profile: "runtime",
    category: "connector",
    route: "rest_adapter",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/gateway/integrations",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "connector.catalog.list",
    title: "Connector & MCP Marketplace Catalog",
    description: "Discover curated connectors, AI hosts, and MCP servers.",
    profile: "runtime",
    category: "connector",
    route: "rest_adapter",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "packages/connectors",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "capability.activate",
    title: "Capability & Connector Activation",
    description: "Register and activate an organization-scoped connector or capability.",
    profile: "runtime",
    category: "capability",
    route: "connector",
    riskClass: "medium",
    requiresApproval: true,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/marketplace-installation",
    baselineEnabled: true,
    allowedRoles: ["owner", "admin", "operator"],
  },
  {
    id: "mcp.pool.list",
    title: "Tenant MCP Pool",
    description: "Inspect registered MCP servers and effective capabilities for the tenant.",
    profile: "runtime",
    category: "tool",
    route: "mcp_pool",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/mcp-pool",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "host.connections.list",
    title: "Connected AI Hosts",
    description: "Inspect host-reported connector estates across ChatGPT, Claude, Cursor, Gemini.",
    profile: "runtime",
    category: "host_connector",
    route: "rest_adapter",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/gateway/host-estate",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },

  // ── Profile 2: Runtime — Governance, Twin, Continuity, Work & Schema ─────
  {
    id: "governance.approvals.list",
    title: "Approval Inbox",
    description: "List pending Twin proposals and governed handoffs awaiting human approval.",
    profile: "runtime",
    category: "policy",
    route: "internal_service",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["decision", "policy"],
    domains: ["*"],
    runtimeTarget: "services/govern",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "governance.approvals.decide",
    title: "Approval Gate Decision",
    description: "Approve or reject a pending governed proposal or handoff.",
    profile: "runtime",
    category: "policy",
    route: "internal_service",
    riskClass: "high",
    requiresApproval: true,
    requiredEntityTypes: ["decision", "policy"],
    domains: ["*"],
    runtimeTarget: "services/govern+services/hermes",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "twin.session.create",
    title: "Twin Session / Ask",
    description: "Query or assign the role-aware Twin grounded in tenant Business Context.",
    profile: "runtime",
    category: "workflow",
    route: "internal_service",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["conversation", "memory"],
    domains: ["*"],
    runtimeTarget: "services/intelligence+services/twin-orchestrator",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "twin.propose",
    title: "Twin Action Proposal",
    description: "Prepare a governed Twin proposal anchored on a Spine work_id.",
    profile: "runtime",
    category: "workflow",
    route: "internal_service",
    riskClass: "medium",
    requiresApproval: true,
    requiredEntityTypes: ["work_item", "decision"],
    domains: ["*"],
    runtimeTarget: "services/govern",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "knowledge.search",
    title: "Knowledge Base Search",
    description: "Search tenant knowledge documents and indexed operational artifacts.",
    profile: "runtime",
    category: "resource",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["document"],
    domains: ["*"],
    runtimeTarget: "services/knowledge",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "continuity.context.get",
    title: "Operational Memory & Continuity",
    description: "Read personal and organizational continuity records.",
    profile: "runtime",
    category: "resource",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["memory"],
    domains: ["*"],
    runtimeTarget: "services/continuity",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "work.items.list",
    title: "Spine Work Items",
    description: "List central Spine work items across domains.",
    profile: "runtime",
    category: "tool",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: ["work_item", "task"],
    domains: ["*"],
    runtimeTarget: "services/spine",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "work.items.create",
    title: "Create Spine Work Item",
    description: "Create a central Spine work item as coordination anchor.",
    profile: "runtime",
    category: "tool",
    route: "internal_service",
    riskClass: "low",
    requiresApproval: false,
    requiredEntityTypes: ["work_item"],
    domains: ["*"],
    runtimeTarget: "services/spine",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "actor.session.get",
    title: "One Auth Actor Scope",
    description: "Read the signed-in actor, role grants, and workspace binding as resolved by the Gateway.",
    profile: "runtime",
    category: "internal_service",
    route: "internal_service",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/gateway",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "workspace.discovery.get",
    title: "Workspace Discovery",
    description: "Read onboarding and workspace discovery state for connector and domain activation.",
    profile: "runtime",
    category: "resource",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/spine",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "projection.profile.get",
    title: "Permitted Projection Profile",
    description: "Resolve the authorized L1 projection profile for a workbench view.",
    profile: "runtime",
    category: "projection",
    route: "spine_plane",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/projection",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "schema.adaptive.get",
    title: "Adaptive Spine Schema State",
    description: "Inspect the current workspace Base Spine Schema v1 and adapted extensions.",
    profile: "runtime",
    category: "schema",
    route: "internal_service",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/schema-ai",
    baselineEnabled: true,
    allowedRoles: ["*"],
  },
  {
    id: "schema.adaptive.propagate",
    title: "Propagate Adaptive Spine Schema",
    description: "Evolve workspace Spine schema as new connector or domain data propagates.",
    profile: "runtime",
    category: "schema",
    route: "internal_service",
    riskClass: "medium",
    requiresApproval: true,
    requiredEntityTypes: [],
    domains: ["*"],
    runtimeTarget: "services/schema-ai",
    baselineEnabled: true,
    allowedRoles: ["owner", "admin", "operator"],
  },

  // ── Profile 1: Dev — Internal Engineering MCP & Tooling Capabilities ─────
  {
    id: "dev.repo.discover",
    title: "Engineering Repo Discovery",
    description: "Inspect monorepo files, branches, and registry metadata.",
    profile: "dev",
    category: "tool",
    route: "mcp_pool",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["engineering", "platform-administration"],
    runtimeTarget: "services/dev-mcp",
    baselineEnabled: false,
    allowedRoles: ["operator"],
  },
  {
    id: "dev.deploy.inspect",
    title: "Infrastructure & Worker Deploy Inspection",
    description: "Read Cloudflare Worker, Neon, and Infisical environment readiness.",
    profile: "dev",
    category: "internal_service",
    route: "mcp_pool",
    riskClass: "read",
    requiresApproval: false,
    requiredEntityTypes: [],
    domains: ["engineering", "platform-administration"],
    runtimeTarget: "services/dev-mcp+services/deployment-mcp",
    baselineEnabled: false,
    allowedRoles: ["operator"],
  },
]);

/**
 * In-memory Unified MCP Registry engine supporting profile separation,
 * Adaptive Spine entity filtering, and governed resolution.
 */
export class UnifiedMcpRegistry {
  readonly #entries = new Map<string, UnifiedRegistryEntry>();

  constructor(entries: readonly UnifiedRegistryEntry[] = UNIFIED_MCP_REGISTRY_CATALOG) {
    for (const entry of entries) {
      this.#entries.set(entry.id, entry);
    }
  }

  register(entry: UnifiedRegistryEntry): void {
    this.#entries.set(entry.id, entry);
  }

  get(capabilityId: string): UnifiedRegistryEntry | undefined {
    return this.#entries.get(capabilityId);
  }

  discover(query: RegistryDiscoveryQuery = {}): UnifiedRegistryEntry[] {
    const entitySet = query.activeEntityTypes ? new Set(query.activeEntityTypes) : null;
    return [...this.#entries.values()].filter((entry) => {
      if (query.profile && entry.profile !== query.profile) return false;
      if (query.category && entry.category !== query.category) return false;
      if (query.includeBaselineOnly && !entry.baselineEnabled) return false;
      if (
        query.domain &&
        !entry.domains.includes("*") &&
        !entry.domains.includes(query.domain)
      ) {
        return false;
      }
      if (
        entitySet &&
        entry.requiredEntityTypes.length > 0 &&
        !entry.requiredEntityTypes.every((et) => entitySet.has(et))
      ) {
        return false;
      }
      if (
        query.role &&
        !entry.allowedRoles.includes("*") &&
        !entry.allowedRoles.includes(query.role)
      ) {
        return false;
      }
      return true;
    });
  }

  resolve(
    capabilityId: string,
    context: { profile?: RegistryProfile; role?: string; activeEntityTypes?: readonly string[] } = {}
  ): RegistryResolution {
    const entry = this.#entries.get(capabilityId);
    if (!entry) {
      return { found: false, authorized: false, reason: `Unknown capability: ${capabilityId}` };
    }
    if (context.profile && entry.profile !== context.profile) {
      return {
        found: true,
        entry,
        authorized: false,
        reason: `Profile mismatch: ${capabilityId} belongs to ${entry.profile} profile`,
      };
    }
    if (
      context.role &&
      !entry.allowedRoles.includes("*") &&
      !entry.allowedRoles.includes(context.role)
    ) {
      return {
        found: true,
        entry,
        authorized: false,
        reason: `Role ${context.role} is not permitted for ${capabilityId}`,
      };
    }
    if (
      context.activeEntityTypes &&
      entry.requiredEntityTypes.length > 0 &&
      !entry.requiredEntityTypes.every((et) => context.activeEntityTypes!.includes(et))
    ) {
      return {
        found: true,
        entry,
        authorized: false,
        reason: `Adaptive Spine missing required entities: ${entry.requiredEntityTypes.join(", ")}`,
      };
    }
    return {
      found: true,
      entry,
      authorized: true,
      route: entry.route,
    };
  }
}
