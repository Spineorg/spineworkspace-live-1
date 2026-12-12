/**
 * Frontend-safe MCP Pool read projection — GET /api/v1/workbench/mcp-pool.
 */

export interface WorkbenchMcpPoolServiceSummary {
  id: string;
  name?: string;
  healthy?: boolean;
}

export interface WorkbenchMcpPoolCapabilitySummary {
  capability: string;
  serviceId?: string;
}

export interface SpineNetworkMcpConfigSummary {
  key: "spinenetworkMCP";
  endpoint: string;
  requiredEnv: readonly string[];
  optionalEnv: readonly string[];
  tenantId?: string;
  organizationId?: string;
  clientId?: string;
  accountId?: string | null;
  ratifiedToolCount: number;
}

export interface RatifiedToolSummary {
  name: string;
  category: "Continuity & Context" | "Business Context & KPIs/Signals/Work" | "Twin & Governed Actions";
  description: string;
  requiresApproval?: boolean;
}

export interface DiscoveredEnvironmentSummary {
  id: string;
  provider: string;
  status: "connected" | "discovered" | "activation_required";
  category?: string;
}

export interface WorkbenchMcpRegistryEntrySummary {
  version: "mcp-registry-entry.v1";
  resourceId: string;
  serverKey: string;
  serverName: string;
  releaseVersion: string;
  trust?: "first_party" | "verified_publisher" | "community" | "unverified";
  registrationStatus: "published" | "revoked";
  plane?: "operational" | "cognitive" | "development";
  declaredCapabilities?: readonly string[];
  status?: string;
}

export interface WorkbenchMcpPoolEvidence {
  version: "workbench-mcp-pool-evidence.v1";
  controlPlane?: "mcp-registry";
  generatedAt: string;
  poolHealthy: boolean;
  services: readonly WorkbenchMcpPoolServiceSummary[];
  capabilities: readonly WorkbenchMcpPoolCapabilitySummary[];
  registryEntries?: readonly WorkbenchMcpRegistryEntrySummary[];
  spineNetworkMcp?: SpineNetworkMcpConfigSummary;
  ratifiedTools?: readonly RatifiedToolSummary[];
  discoveredEnvironments?: readonly DiscoveredEnvironmentSummary[];
}

export type WorkbenchMcpRegistryEvidence = WorkbenchMcpPoolEvidence;

export const SPINE_NETWORK_RATIFIED_TOOLS: readonly RatifiedToolSummary[] = [
  // ── 1. Continuity & Context (13 tools) ──
  {
    name: "get_my_continuity",
    category: "Continuity & Context",
    description: "Get the governed continuity and permitted business context relevant to the authenticated actor's work.",
  },
  {
    name: "get_active_context",
    category: "Continuity & Context",
    description: "Get the authenticated actor's latest active work context.",
  },
  {
    name: "get_my_focus",
    category: "Continuity & Context",
    description: "Get the current work, entity, or view in focus for the authenticated actor.",
  },
  {
    name: "get_context",
    category: "Continuity & Context",
    description: "Get an authorized canonical context by entity reference.",
  },
  {
    name: "get_changes",
    category: "Continuity & Context",
    description: "Get material changes related to the active or referenced work context.",
  },
  {
    name: "get_related",
    category: "Continuity & Context",
    description: "Get authorized relationships for a referenced canonical context.",
  },
  {
    name: "get_history",
    category: "Continuity & Context",
    description: "Get governed continuity history for the active work context.",
  },
  {
    name: "get_commitments",
    category: "Continuity & Context",
    description: "Get open commitments in the authenticated actor's permitted continuity.",
  },
  {
    name: "get_decisions",
    category: "Continuity & Context",
    description: "Get relevant prior decisions in the authenticated actor's permitted continuity.",
  },
  {
    name: "get_permitted_memory",
    category: "Continuity & Context",
    description: "Get permitted memory only; staging and private reasoning never cross this boundary.",
  },
  {
    name: "get_relevant_knowledge",
    category: "Continuity & Context",
    description: "Retrieve relevant governed knowledge for a question or active work context.",
  },
  {
    name: "get_context_continuity",
    category: "Continuity & Context",
    description: "Get context continuity for the actor's work context: baseline, changes since, and salience.",
  },
  {
    name: "get_entity_detail",
    category: "Continuity & Context",
    description: "Get the full attribute/property map for a canonical entity plus its relationship edges and provenance.",
  },

  // ── 2. Business Context & KPIs/Signals/Work (8 tools) ──
  {
    name: "get_goals",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get the organization's current goals, objectives, and priorities from the Business Context Spine.",
  },
  {
    name: "get_kpis",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get current KPIs, targets, and business impact metrics from the Business Context Spine.",
  },
  {
    name: "get_signals",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get active signals, risks, and deviations requiring attention from the Business Context Spine.",
  },
  {
    name: "get_work",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get Work items — the primary coordination unit — from the Business Context Spine.",
  },
  {
    name: "get_evidence",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get evidence and verification records supporting the current Business Context.",
  },
  {
    name: "get_business_context",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get the full Business Context bundle — org profile, goals, KPIs, priorities, active work, and signals.",
  },
  {
    name: "get_change_impact",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get the governed impact assessment for a change or entity.",
  },
  {
    name: "get_impact_summary",
    category: "Business Context & KPIs/Signals/Work",
    description: "Get ranked impact analysis across the active window ordered by effect on goals, KPIs, and work.",
  },

  // ── 3. Twin & Governed Actions (8 tools) ──
  {
    name: "ask_twin",
    category: "Twin & Governed Actions",
    description: "Open an explicit Twin inquiry that inherits permitted work and business context.",
  },
  {
    name: "assign_twin",
    category: "Twin & Governed Actions",
    description: "Request a reviewable preparation artifact grounded in permitted work and business context.",
  },
  {
    name: "get_prepared_work",
    category: "Twin & Governed Actions",
    description: "List reviewable prepared work available to the authenticated actor.",
  },
  {
    name: "get_available_actions",
    category: "Twin & Governed Actions",
    description: "List currently addressable, governed actions for the active context.",
  },
  {
    name: "prepare_action",
    category: "Twin & Governed Actions",
    description: "Prepare a proposed action for governance; it does not perform the action.",
    requiresApproval: true,
  },
  {
    name: "get_action_plan",
    category: "Twin & Governed Actions",
    description: "Get an immutable, reviewable plan or proposal by reference.",
  },
  {
    name: "approve_action",
    category: "Twin & Governed Actions",
    description: "Request human approval for a prepared action plan via interactive Workbench approval URL.",
    requiresApproval: true,
  },
  {
    name: "store_in_spine",
    category: "Twin & Governed Actions",
    description: "Submit an observation, decision, commitment, or learning to governed Spine promotion.",
    requiresApproval: true,
  },
];
