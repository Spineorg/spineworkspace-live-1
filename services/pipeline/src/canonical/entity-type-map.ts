/**
 * Entity Type Mapping
 *
 * Maps domain-specific entity types to canonical Spine root concepts.
 * This is the bridge between the adaptive resolver's domain profiles
 * and the canonical Spine ontology.
 *
 * Domain types inherit from root concepts:
 *   CRMAccount     → inherits from Asset + Organization
 *   CRMLead        → inherits from Person + Outcome
 *   CRMOpportunity → inherits from Process + Outcome
 *   Ticket         → inherits from Process + Outcome
 *   etc.
 */

// Types from the expanded Canon 6.1 §C canonical object inventory
type EntityType =
  | "Organization"
  | "Account"
  | "Person"
  | "Team"
  | "Lead"
  | "Opportunity"
  | "Contract"
  | "Subscription"
  | "Product"
  | "Order"
  | "Invoice"
  | "Ticket"
  | "Meeting"
  | "Task"
  | "Project"
  | "Campaign"
  | "Employee"
  | "Feature"
  | "Bug"
  | "Release"
  | "Knowledge"
  | "KPI"
  | "Signal"
  | "Work"
  | "Decision"
  | "Commitment"
  | "Payment"
  | "Goal"
  | "Repository"
  | "EvidenceRecord"
  | "Policy"
  | "Approval"
  | "ExecutionPlan"
  | "OutcomeEvent"
  | "ContinuityRun"
  | "ConnectionBinding"
  | "Capability"
  | "Workspace"
  | "Asset"
  | "Conversation"
  | "Objective"
  | "Outcome";

type RelationType =
  | "owns"
  | "belongs_to"
  | "depends_on"
  | "reports_to"
  | "assigned_to"
  | "produces"
  | "uses"
  | "part_of"
  | "measured_by"
  | "governs"
  | "constrained_by"
  | "informs"
  | "reinforces"
  | "generates"
  | "promotes_to"
  | "derived_from"
  | "supersedes"
  | "contested_by";

// ─── Type Definitions ───────────────────────────────────────────────────────

export interface EntityTypeMapping {
  /** Canonical root concept this entity maps to */
  canonical_type: EntityType;
  /** Additional root concepts this entity inherits from */
  inherits_from: EntityType[];
  /** Default relationships to create when this entity is created */
  default_relationships?: Array<{
    relation_type: RelationType;
    target_type_pattern: string; // e.g., "same_account", "same_tenant"
  }>;
}

// ─── Domain → Canonical Type Map ────────────────────────────────────────────

/**
 * Maps every domain-specific entity type to its canonical root concept.
 * This is the single source of truth for type inheritance.
 */
export const ENTITY_TYPE_MAP: Record<string, EntityTypeMapping> = {
  // ── Core Spine entities (Canon 6.1 §C) ──
  account: {
    canonical_type: "Account",
    inherits_from: [],
    default_relationships: [{ relation_type: "owns", target_type_pattern: "contact" }],
  },
  contact: {
    canonical_type: "Person",
    inherits_from: [],
    default_relationships: [{ relation_type: "belongs_to", target_type_pattern: "account" }],
  },
  person: {
    canonical_type: "Person",
    inherits_from: [],
  },
  organization: {
    canonical_type: "Organization",
    inherits_from: [],
  },
  team: {
    canonical_type: "Team",
    inherits_from: [],
  },
  project: {
    canonical_type: "Project",
    inherits_from: [],
  },
  objective: {
    canonical_type: "Objective",
    inherits_from: [],
  },
  outcome: {
    canonical_type: "Outcome",
    inherits_from: [],
  },
  asset: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  knowledge: {
    canonical_type: "Knowledge",
    inherits_from: [],
  },
  decision: {
    canonical_type: "Decision",
    inherits_from: [],
  },
  policy: {
    canonical_type: "Policy",
    inherits_from: [],
  },
  capability: {
    canonical_type: "Capability",
    inherits_from: [],
  },
  signal: {
    canonical_type: "Signal",
    inherits_from: [],
  },
  work: {
    canonical_type: "Work",
    inherits_from: [],
  },
  // Additive work-item aliases (G-20 / FEAT-004): domain vocabularies that
  // denote a unit of coordinated Human-AI work all resolve to canonical Work.
  work_item: {
    canonical_type: "Work",
    inherits_from: [],
  },
  action_item: {
    canonical_type: "Work",
    inherits_from: [],
  },
  intervention: {
    canonical_type: "Work",
    inherits_from: [],
  },
  goal: {
    canonical_type: "Goal",
    inherits_from: [],
  },

  // ── Sales domain (Canon 6.1 §4.4-4.5) ──
  lead: {
    canonical_type: "Lead",
    inherits_from: [],
    default_relationships: [{ relation_type: "belongs_to", target_type_pattern: "account" }],
  },
  deal: {
    canonical_type: "Opportunity",
    inherits_from: [],
    default_relationships: [
      { relation_type: "belongs_to", target_type_pattern: "account" },
      { relation_type: "assigned_to", target_type_pattern: "contact" },
    ],
  },
  opportunity: {
    canonical_type: "Opportunity",
    inherits_from: [],
    default_relationships: [{ relation_type: "belongs_to", target_type_pattern: "account" }],
  },

  // ── Marketing domain (Canon 6.1 §4.15) ──
  campaign: {
    canonical_type: "Campaign",
    inherits_from: [],
  },
  campaign_block: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  audience: {
    canonical_type: "Policy",
    inherits_from: [],
  },
  interaction_event: {
    canonical_type: "Meeting",
    inherits_from: [],
  },
  delivery: {
    canonical_type: "OutcomeEvent",
    inherits_from: [],
  },

  // ── RevOps domain ──
  quota: {
    canonical_type: "Objective",
    inherits_from: [],
  },
  forecast: {
    canonical_type: "Signal",
    inherits_from: [],
  },
  kpi: {
    canonical_type: "KPI",
    inherits_from: [],
  },

  // ── Customer Success domain (Canon 6.1 §4.11) ──
  account_health: {
    canonical_type: "Signal",
    inherits_from: [],
  },
  renewal: {
    canonical_type: "Work",
    inherits_from: [],
  },
  risk_register: {
    canonical_type: "Decision",
    inherits_from: [],
  },
  success_plan: {
    canonical_type: "Project",
    inherits_from: [],
  },
  strategic_objective: {
    canonical_type: "Objective",
    inherits_from: [],
  },
  engagement: {
    canonical_type: "Meeting",
    inherits_from: [],
  },
  task: {
    canonical_type: "Task",
    inherits_from: [],
  },
  initiative: {
    canonical_type: "Project",
    inherits_from: [],
  },

  // ── Support domain (Canon 6.1 §4.11) ──
  ticket: {
    canonical_type: "Ticket",
    inherits_from: [],
    default_relationships: [
      { relation_type: "belongs_to", target_type_pattern: "account" },
      { relation_type: "assigned_to", target_type_pattern: "contact" },
    ],
  },
  incident: {
    canonical_type: "Bug",
    inherits_from: [],
  },
  csat: {
    canonical_type: "Signal",
    inherits_from: [],
  },

  // ── Engineering domain (Canon 6.1 §4.17-4.19) ──
  sprint: {
    canonical_type: "Project",
    inherits_from: [],
  },
  deploy: {
    canonical_type: "Release",
    inherits_from: [],
  },
  feature: {
    canonical_type: "Feature",
    inherits_from: [],
  },
  repository: {
    canonical_type: "Repository",
    inherits_from: [],
  },
  release: {
    canonical_type: "Release",
    inherits_from: [],
  },
  // ── Infrastructure domain: the deployed estate is context, not a separate
  // schema. Workers, MCP servers, integrations and agents are Assets; a
  // dependency is expressed as a `depends_on` edge, never as a new root type.
  service: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  worker: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  mcp_server: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  integration: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  agent: {
    canonical_type: "Asset",
    inherits_from: [],
  },
  // Provider resource classes (D1, KV, R2, queues, Durable Objects, workflows,
  // Vectorize, Hyperdrive, AI Gateway, Cloud Run, Neon, repositories, Composio,
  // Agent Registry, MCP Pool, Model Gateway, observability) share one source
  // type. `resource_kind` on the record keeps the specific class; the canonical
  // root stays Asset, so no provider gets a schema of its own.
  infra_resource: {
    canonical_type: "Asset",
    inherits_from: [],
  },

  // ── Product domain (Canon 6.1 §4.8) ──
  product: {
    canonical_type: "Product",
    inherits_from: [],
  },

  // ── Finance domain (Canon 6.1 §4.6-4.10) ──
  invoice: {
    canonical_type: "Invoice",
    inherits_from: [],
  },
  contract: {
    canonical_type: "Contract",
    inherits_from: [],
  },
  subscription: {
    canonical_type: "Subscription",
    inherits_from: [],
  },
  order: {
    canonical_type: "Order",
    inherits_from: [],
  },
  payment: {
    canonical_type: "Payment",
    inherits_from: [],
  },

  // ── HR domain (Canon 6.1 §4.16) ──
  employee: {
    canonical_type: "Employee",
    inherits_from: [],
  },

  // ── Generic fallbacks ──
  document: {
    canonical_type: "Knowledge",
    inherits_from: [],
  },
  event: {
    canonical_type: "Meeting",
    inherits_from: [],
  },
  calendar_event: {
    canonical_type: "Meeting",
    inherits_from: [],
  },
  note: {
    canonical_type: "Knowledge",
    inherits_from: [],
  },
  conversation: {
    canonical_type: "Meeting",
    inherits_from: [],
  },
  memory: {
    canonical_type: "Knowledge",
    inherits_from: [],
  },
  // Gmail and other mail connectors. Fortress read model is Conversation.
  email: {
    canonical_type: "Conversation",
    inherits_from: [],
  },
  // Drive files and Notion pages. The adapters emit `file` (and Notion's
  // classifier also knows `page`). Both are knowledge the twin can read.
  file: {
    canonical_type: "Knowledge",
    inherits_from: [],
  },
  page: {
    canonical_type: "Knowledge",
    inherits_from: [],
  },
};

// ─── Domain Resolution ──────────────────────────────────────────────────────

/**
 * Maps entity types to their primary domain.
 * Used for routing writes to domain-partitioned tables.
 */
export const ENTITY_TYPE_TO_DOMAIN: Record<string, string> = {
  // Core
  account: "decide",
  contact: "decide",
  person: "decide",
  organization: "decide",
  team: "decide",

  // Sales
  deal: "decide",
  opportunity: "decide",

  // Marketing
  campaign: "grow",
  campaign_block: "grow",
  audience: "grow",
  interaction_event: "grow",
  delivery: "grow",

  // RevOps
  quota: "decide",
  forecast: "decide",
  kpi: "decide",

  // CS
  account_health: "grow",
  renewal: "grow",
  risk_register: "grow",
  success_plan: "grow",
  strategic_objective: "grow",
  engagement: "grow",
  task: "build",
  initiative: "grow",

  // Support
  ticket: "run",
  csat: "run",

  // Engineering
  sprint: "build",
  incident: "run",
  deploy: "build",
  feature: "build",

  // Product
  product: "build",

  // Finance
  invoice: "decide",
  contract: "decide",
  subscription: "decide",

  // Generic
  document: "cross",
  event: "cross",
  note: "cross",
  goal: "decide",
  metric: "cross",
  signal: "cross",
  context_extraction: "cross",
  file: "cross",
  evidence_ref: "cross",
  action: "cross",
};

// ─── Helper Functions ───────────────────────────────────────────────────────

/**
 * Canonical type for a mapped source type.
 * Unmapped source types return null. Callers must quarantine them.
 * They must not be stored as Asset or any other canonical type.
 */
export function getCanonicalType(entityType: string): EntityType | null {
  const mapping = ENTITY_TYPE_MAP[entityType.toLowerCase()];
  return mapping?.canonical_type ?? null;
}

/**
 * Get the full type mapping for an entity type.
 */
export function getTypeMapping(entityType: string): EntityTypeMapping | undefined {
  return ENTITY_TYPE_MAP[entityType.toLowerCase()];
}

/**
 * Get the domain for an entity type (for D1 table routing).
 */
export function getDomainForEntityType(entityType: string): string {
  return ENTITY_TYPE_TO_DOMAIN[entityType.toLowerCase()] ?? "cross";
}

/**
 * Extract typed fields from raw data for the canonical entity.
 * Returns fields that map to the canonical entity schema.
 */
export function extractCanonicalFields(
  entityType: string,
  data: Record<string, unknown>
): Partial<{
  name: string;
  status: string;
  domain: string;
  industry: string;
  role: string;
  department: string;
}> {
  const mapping = getTypeMapping(entityType);
  if (!mapping) return {};

  return {
    name:
      (data.name as string) ??
      (data.Name as string) ??
      (data.title as string) ??
      (data.Title as string) ??
      (data.subject as string) ??
      null,
    status: (data.status as string) ?? "active",
    domain: (data.domain as string) ?? null,
    industry: (data.industry as string) ?? null,
    role: (data.role as string) ?? null,
    department: (data.department as string) ?? null,
  };
}

/**
 * Generate a stable canonical_id from an entity type and source ID.
 * This ensures the same real-world thing always gets the same canonical_id.
 */
export function generateCanonicalId(
  entityType: string,
  sourceId: string,
  tenantId: string
): string {
  // Use a deterministic hash to ensure stability
  const input = `${tenantId}:${entityType}:${sourceId}`;
  // Simple hash for now; could use crypto.subtle.digest in production
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return `canon_${Math.abs(hash).toString(36)}`;
}
