/**
 * Operational Entity Definitions
 *
 * The ontology (16 root concepts) is stable and universal.
 * What adapts is the operational definition of each concept:
 *
 *   - What fields does an Organization have for SaaS vs Healthcare?
 *   - What relationships are valid for this tenant's domain?
 *   - What governance rules apply to this entity type?
 *   - What connector mappings produce this entity type?
 *   - What memory categories are relevant?
 *
 * The adaptive resolver (spine-schema.ts) determines which definitions
 * apply to a given tenant based on Identity × Department × Industry.
 *
 * This module defines the universe of possible operational definitions.
 * The bridge selects which ones apply per tenant.
 */

// ─── Core Types ─────────────────────────────────────────────────────────────

export type EntityType =
  | "Organization"
  | "Workspace"
  | "Person"
  | "Team"
  | "Process"
  | "Project"
  | "Objective"
  | "Outcome"
  | "Asset"
  | "Knowledge"
  | "Decision"
  | "Policy"
  | "Capability"
  | "Signal"
  | "Memory"
  | "Conversation"
  | "Tenant"
  | "Entity"
  | "Relationship"
  | "Timeline"
  | "Activity"
  | "Evidence"
  | "Provenance";

export type RelationType =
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
  | "contested_by"
  | "treated_by"
  | "manages"
  | "supports"
  | "escalated_to"
  | "renewed_by"
  | "invoiced_for"
  | "deployed_to"
  | "authored_by";

export type GovernanceLevel = "none" | "audit" | "approval" | "strict_approval";

export interface EntityField {
  name: string;
  type: "string" | "number" | "boolean" | "date" | "json" | "enum";
  required: boolean;
  description: string;
  enum_values?: string[];
  /** Whether this field is queryable (indexed) or only in payload */
  queryable: boolean;
}

export interface RelationshipPattern {
  relation_type: RelationType;
  target_type: EntityType;
  description: string;
  /** Is this relationship required or optional? */
  required: boolean;
  /** Maximum cardinality (1 = one-to-one, N = one-to-many) */
  cardinality: "1" | "N";
}

export interface ConnectorMapping {
  connector: string; // 'salesforce', 'hubspot', 'github', etc.
  /** How the connector's entity maps to canonical type */
  entity_map: Record<string, EntityType>;
  /** Which fields from the connector map to which canonical fields */
  field_map: Record<string, string>;
  /** Evidence types this connector produces */
  evidence_types: string[];
}

export interface GovernanceRule {
  /** What triggers this governance rule */
  trigger: "create" | "update" | "delete" | "promote" | "execute";
  /** What governance level applies */
  level: GovernanceLevel;
  /** What evidence is required */
  evidence_required: string[];
  /** Who must approve (if approval required) */
  approvers?: string[];
  /** Audit trail requirements */
  audit_fields?: string[];
}

export interface MemoryCategory {
  name: string;
  description: string;
  /** TTL in seconds (null = persistent) */
  ttl_seconds: number | null;
  /** Is this memory promoted to org memory? */
  auto_promote: boolean;
  /** Governance level for promotion */
  promotion_governance: GovernanceLevel;
}

export interface ProjectionField {
  field: string;
  label: string;
  /** How to display this field */
  display: "text" | "number" | "currency" | "percentage" | "date" | "status" | "chart";
  /** Aggregation for dashboard views */
  aggregation?: "sum" | "avg" | "count" | "min" | "max" | "trend";
}

// ─── Operational Definition ─────────────────────────────────────────────────

export interface OperationalDefinition {
  /** The canonical root concept this defines */
  canonical_type: EntityType;
  /** Human-readable name */
  name: string;
  /** Description */
  description: string;

  /** What fields this entity type has in this operational context */
  fields: EntityField[];

  /** What relationships are valid for this entity type */
  relationships: RelationshipPattern[];

  /** How external connectors map to this entity type */
  connector_mappings: ConnectorMapping[];

  /** Governance rules for this entity type */
  governance: GovernanceRule[];

  /** Memory categories relevant to this entity type */
  memory_categories: MemoryCategory[];

  /** How this entity type appears in projections */
  projection_fields: ProjectionField[];
}

// ─── Industry-Specific Definitions ──────────────────────────────────────────

/**
 * Operational definitions for Organization, varying by industry.
 * The ontology concept is stable. The definition adapts.
 */
export const ORGANIZATION_DEFINITIONS: Record<string, OperationalDefinition> = {
  saas: {
    canonical_type: "Organization",
    name: "SaaS Company",
    description: "Subscription-based software company",
    fields: [
      {
        name: "name",
        type: "string",
        required: true,
        description: "Company name",
        queryable: true,
      },
      {
        name: "domain",
        type: "string",
        required: false,
        description: "Business domain",
        queryable: true,
      },
      {
        name: "industry",
        type: "string",
        required: false,
        description: "Industry vertical",
        queryable: true,
      },
      {
        name: "arr",
        type: "number",
        required: false,
        description: "Annual Recurring Revenue",
        queryable: true,
      },
      {
        name: "mrr",
        type: "number",
        required: false,
        description: "Monthly Recurring Revenue",
        queryable: true,
      },
      {
        name: "renewal_date",
        type: "date",
        required: false,
        description: "Next renewal date",
        queryable: true,
      },
      {
        name: "health_score",
        type: "number",
        required: false,
        description: "Account health score (0-100)",
        queryable: true,
      },
      {
        name: "usage_score",
        type: "number",
        required: false,
        description: "Product usage score",
        queryable: false,
      },
      {
        name: "segment",
        type: "enum",
        required: false,
        description: "Customer segment",
        queryable: true,
        enum_values: ["enterprise", "mid-market", "smb", "startup"],
      },
      {
        name: "tier",
        type: "enum",
        required: false,
        description: "Subscription tier",
        queryable: true,
        enum_values: ["free", "starter", "pro", "enterprise"],
      },
    ],
    relationships: [
      {
        relation_type: "owns",
        target_type: "Person",
        description: "Has contacts",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "owns",
        target_type: "Process",
        description: "Has opportunities",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "measured_by",
        target_type: "Signal",
        description: "Has health signals",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "part_of",
        target_type: "Organization",
        description: "Parent company",
        required: false,
        cardinality: "1",
      },
    ],
    connector_mappings: [
      {
        connector: "salesforce",
        entity_map: { Account: "Organization" },
        field_map: { Name: "name", Industry: "industry", AnnualRevenue: "arr" },
        evidence_types: ["account_update", "opportunity_change"],
      },
      {
        connector: "hubspot",
        entity_map: { Company: "Organization" },
        field_map: { name: "name", industry: "industry", annualrevenue: "arr" },
        evidence_types: ["company_update", "deal_change"],
      },
    ],
    governance: [
      {
        trigger: "update",
        level: "audit",
        evidence_required: ["source_connector"],
        audit_fields: ["arr", "health_score"],
      },
    ],
    memory_categories: [
      {
        name: "account_context",
        description: "Account background and history",
        ttl_seconds: 90 * 86400,
        auto_promote: true,
        promotion_governance: "none",
      },
      {
        name: "relationship",
        description: "Key stakeholder relationships",
        ttl_seconds: null,
        auto_promote: true,
        promotion_governance: "none",
      },
      {
        name: "risk",
        description: "Risk factors and mitigations",
        ttl_seconds: 30 * 86400,
        auto_promote: false,
        promotion_governance: "approval",
      },
    ],
    projection_fields: [
      { field: "name", label: "Company", display: "text" },
      { field: "arr", label: "ARR", display: "currency", aggregation: "sum" },
      { field: "health_score", label: "Health", display: "percentage", aggregation: "avg" },
      { field: "renewal_date", label: "Renewal", display: "date" },
      { field: "segment", label: "Segment", display: "status" },
    ],
  },

  healthcare: {
    canonical_type: "Organization",
    name: "Healthcare Organization",
    description: "Hospital, clinic, or healthcare provider",
    fields: [
      {
        name: "name",
        type: "string",
        required: true,
        description: "Organization name",
        queryable: true,
      },
      {
        name: "type",
        type: "enum",
        required: true,
        description: "Organization type",
        queryable: true,
        enum_values: ["hospital", "clinic", "lab", "pharmacy", "insurance"],
      },
      {
        name: "department",
        type: "string",
        required: false,
        description: "Department",
        queryable: true,
      },
      {
        name: "budget",
        type: "number",
        required: false,
        description: "Annual budget",
        queryable: true,
      },
      {
        name: "program",
        type: "string",
        required: false,
        description: "Program or initiative",
        queryable: false,
      },
      {
        name: "compliance_status",
        type: "enum",
        required: false,
        description: "Regulatory compliance",
        queryable: true,
        enum_values: ["compliant", "pending_audit", "non_compliant"],
      },
      {
        name: "accreditation",
        type: "string",
        required: false,
        description: "Accreditation body",
        queryable: false,
      },
      {
        name: "patient_capacity",
        type: "number",
        required: false,
        description: "Maximum patient capacity",
        queryable: false,
      },
    ],
    relationships: [
      {
        relation_type: "manages",
        target_type: "Person",
        description: "Manages patients/staff",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "governs",
        target_type: "Policy",
        description: "Subject to policies",
        required: true,
        cardinality: "N",
      },
      {
        relation_type: "constrained_by",
        target_type: "Policy",
        description: "Regulatory constraints",
        required: true,
        cardinality: "N",
      },
    ],
    connector_mappings: [
      {
        connector: "epic",
        entity_map: { Facility: "Organization" },
        field_map: { Name: "name", Type: "type", Department: "department" },
        evidence_types: ["patient_encounter", "clinical_note"],
      },
    ],
    governance: [
      {
        trigger: "create",
        level: "strict_approval",
        evidence_required: ["compliance_check"],
        approvers: ["compliance_officer"],
      },
      {
        trigger: "update",
        level: "strict_approval",
        evidence_required: ["audit_trail"],
        audit_fields: ["compliance_status", "accreditation"],
      },
      {
        trigger: "delete",
        level: "strict_approval",
        evidence_required: ["regulatory_review"],
        approvers: ["legal", "compliance_officer"],
      },
    ],
    memory_categories: [
      {
        name: "patient_context",
        description: "Patient relationship history",
        ttl_seconds: null,
        auto_promote: false,
        promotion_governance: "strict_approval",
      },
      {
        name: "compliance",
        description: "Regulatory compliance status",
        ttl_seconds: null,
        auto_promote: false,
        promotion_governance: "strict_approval",
      },
      {
        name: "clinical",
        description: "Clinical operational data",
        ttl_seconds: 90 * 86400,
        auto_promote: false,
        promotion_governance: "approval",
      },
    ],
    projection_fields: [
      { field: "name", label: "Organization", display: "text" },
      { field: "type", label: "Type", display: "status" },
      { field: "compliance_status", label: "Compliance", display: "status" },
      { field: "budget", label: "Budget", display: "currency", aggregation: "sum" },
      { field: "patient_capacity", label: "Capacity", display: "number", aggregation: "avg" },
    ],
  },

  manufacturing: {
    canonical_type: "Organization",
    name: "Manufacturing Company",
    description: "Factory or manufacturing operation",
    fields: [
      {
        name: "name",
        type: "string",
        required: true,
        description: "Company name",
        queryable: true,
      },
      {
        name: "factory",
        type: "string",
        required: false,
        description: "Factory name/location",
        queryable: true,
      },
      {
        name: "supplier_tier",
        type: "enum",
        required: false,
        description: "Supplier tier",
        queryable: true,
        enum_values: ["tier1", "tier2", "tier3"],
      },
      {
        name: "quality_rating",
        type: "number",
        required: false,
        description: "Quality rating (0-100)",
        queryable: true,
      },
      {
        name: "production_capacity",
        type: "number",
        required: false,
        description: "Units per month",
        queryable: false,
      },
      {
        name: "certifications",
        type: "json",
        required: false,
        description: "ISO/quality certifications",
        queryable: false,
      },
    ],
    relationships: [
      {
        relation_type: "uses",
        target_type: "Asset",
        description: "Uses equipment/materials",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "produces",
        target_type: "Asset",
        description: "Produces goods",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "depends_on",
        target_type: "Organization",
        description: "Supplier relationships",
        required: false,
        cardinality: "N",
      },
    ],
    connector_mappings: [
      {
        connector: "sap",
        entity_map: { Vendor: "Organization", Customer: "Organization" },
        field_map: { Name1: "name", Factory: "factory", QualityScore: "quality_rating" },
        evidence_types: ["purchase_order", "quality_inspection"],
      },
    ],
    governance: [
      {
        trigger: "update",
        level: "audit",
        evidence_required: ["quality_record"],
        audit_fields: ["quality_rating", "certifications"],
      },
    ],
    memory_categories: [
      {
        name: "supplier_context",
        description: "Supplier relationship history",
        ttl_seconds: null,
        auto_promote: true,
        promotion_governance: "none",
      },
      {
        name: "quality",
        description: "Quality metrics and issues",
        ttl_seconds: 90 * 86400,
        auto_promote: false,
        promotion_governance: "approval",
      },
    ],
    projection_fields: [
      { field: "name", label: "Company", display: "text" },
      { field: "factory", label: "Factory", display: "text" },
      { field: "quality_rating", label: "Quality", display: "percentage", aggregation: "avg" },
      { field: "supplier_tier", label: "Tier", display: "status" },
    ],
  },
};

/**
 * Operational definitions for Person, varying by department.
 */
export const PERSON_DEFINITIONS: Record<string, OperationalDefinition> = {
  CUSTOMER_SUCCESS: {
    canonical_type: "Person",
    name: "Customer Contact",
    description: "External contact at a customer organization",
    fields: [
      { name: "name", type: "string", required: true, description: "Full name", queryable: true },
      {
        name: "email",
        type: "string",
        required: false,
        description: "Email address",
        queryable: true,
      },
      {
        name: "role",
        type: "string",
        required: false,
        description: "Job title/role",
        queryable: true,
      },
      {
        name: "department",
        type: "string",
        required: false,
        description: "Department",
        queryable: true,
      },
      {
        name: "seniority",
        type: "enum",
        required: false,
        description: "Seniority level",
        queryable: true,
        enum_values: ["executive", "director", "manager", "individual_contributor"],
      },
      {
        name: "is_decision_maker",
        type: "boolean",
        required: false,
        description: "Is this a decision maker?",
        queryable: true,
      },
      {
        name: "last_engagement",
        type: "date",
        required: false,
        description: "Last interaction date",
        queryable: true,
      },
    ],
    relationships: [
      {
        relation_type: "belongs_to",
        target_type: "Organization",
        description: "Works at",
        required: true,
        cardinality: "1",
      },
      {
        relation_type: "reports_to",
        target_type: "Person",
        description: "Reports to",
        required: false,
        cardinality: "1",
      },
      {
        relation_type: "informs",
        target_type: "Signal",
        description: "Generates signals",
        required: false,
        cardinality: "N",
      },
    ],
    connector_mappings: [
      {
        connector: "salesforce",
        entity_map: { Contact: "Person", Lead: "Person" },
        field_map: { Name: "name", Email: "email", Title: "role", Department: "department" },
        evidence_types: ["contact_update", "activity_log"],
      },
      {
        connector: "hubspot",
        entity_map: { Contact: "Person" },
        field_map: { email: "email", firstname: "name", jobtitle: "role" },
        evidence_types: ["contact_update", "email_engagement"],
      },
    ],
    governance: [
      {
        trigger: "update",
        level: "audit",
        evidence_required: ["source_connector"],
        audit_fields: ["role", "department"],
      },
    ],
    memory_categories: [
      {
        name: "relationship",
        description: "Interaction history",
        ttl_seconds: null,
        auto_promote: true,
        promotion_governance: "none",
      },
      {
        name: "preference",
        description: "Communication preferences",
        ttl_seconds: null,
        auto_promote: true,
        promotion_governance: "none",
      },
    ],
    projection_fields: [
      { field: "name", label: "Name", display: "text" },
      { field: "role", label: "Role", display: "text" },
      { field: "department", label: "Department", display: "text" },
      { field: "seniority", label: "Level", display: "status" },
      { field: "last_engagement", label: "Last Contact", display: "date" },
    ],
  },

  SALES: {
    canonical_type: "Person",
    name: "Sales Contact",
    description: "Contact in a sales opportunity",
    fields: [
      { name: "name", type: "string", required: true, description: "Full name", queryable: true },
      {
        name: "email",
        type: "string",
        required: false,
        description: "Email address",
        queryable: true,
      },
      { name: "role", type: "string", required: false, description: "Job title", queryable: true },
      {
        name: "is_champion",
        type: "boolean",
        required: false,
        description: "Is this a champion?",
        queryable: true,
      },
      {
        name: "is_blocker",
        type: "boolean",
        required: false,
        description: "Is this a blocker?",
        queryable: true,
      },
      {
        name: "engagement_score",
        type: "number",
        required: false,
        description: "Engagement score (0-100)",
        queryable: true,
      },
    ],
    relationships: [
      {
        relation_type: "belongs_to",
        target_type: "Organization",
        description: "Works at",
        required: true,
        cardinality: "1",
      },
      {
        relation_type: "assigned_to",
        target_type: "Process",
        description: "Involved in deals",
        required: false,
        cardinality: "N",
      },
    ],
    connector_mappings: [
      {
        connector: "salesforce",
        entity_map: { Contact: "Person", Lead: "Person" },
        field_map: { Name: "name", Email: "email", Title: "role" },
        evidence_types: ["contact_update", "opportunity_contact"],
      },
    ],
    governance: [
      {
        trigger: "update",
        level: "audit",
        evidence_required: ["source_connector"],
        audit_fields: ["is_champion", "is_blocker"],
      },
    ],
    memory_categories: [
      {
        name: "deal_context",
        description: "Deal-related context",
        ttl_seconds: 90 * 86400,
        auto_promote: false,
        promotion_governance: "approval",
      },
      {
        name: "objection",
        description: "Sales objections and responses",
        ttl_seconds: 30 * 86400,
        auto_promote: false,
        promotion_governance: "approval",
      },
    ],
    projection_fields: [
      { field: "name", label: "Name", display: "text" },
      { field: "role", label: "Role", display: "text" },
      { field: "engagement_score", label: "Engagement", display: "percentage", aggregation: "avg" },
      { field: "is_champion", label: "Champion", display: "status" },
    ],
  },

  PRODUCT_ENGINEERING: {
    canonical_type: "Person",
    name: "Team Member",
    description: "Engineering or product team member",
    fields: [
      { name: "name", type: "string", required: true, description: "Full name", queryable: true },
      {
        name: "email",
        type: "string",
        required: false,
        description: "Email address",
        queryable: true,
      },
      {
        name: "role",
        type: "string",
        required: false,
        description: "Role (IC, Tech Lead, Manager)",
        queryable: true,
      },
      { name: "team", type: "string", required: false, description: "Team name", queryable: true },
      {
        name: "github_handle",
        type: "string",
        required: false,
        description: "GitHub username",
        queryable: true,
      },
      {
        name: "velocity_score",
        type: "number",
        required: false,
        description: "Velocity score",
        queryable: false,
      },
    ],
    relationships: [
      {
        relation_type: "belongs_to",
        target_type: "Team",
        description: "On team",
        required: true,
        cardinality: "1",
      },
      {
        relation_type: "assigned_to",
        target_type: "Project",
        description: "Working on",
        required: false,
        cardinality: "N",
      },
      {
        relation_type: "produces",
        target_type: "Asset",
        description: "Produces code/artifacts",
        required: false,
        cardinality: "N",
      },
    ],
    connector_mappings: [
      {
        connector: "github",
        entity_map: { User: "Person" },
        field_map: { login: "github_handle", name: "name", email: "email" },
        evidence_types: ["commit", "pull_request", "issue_comment"],
      },
    ],
    governance: [{ trigger: "update", level: "none", evidence_required: [], audit_fields: [] }],
    memory_categories: [
      {
        name: "project_context",
        description: "Project-related context",
        ttl_seconds: 30 * 86400,
        auto_promote: true,
        promotion_governance: "none",
      },
      {
        name: "convention",
        description: "Team conventions and patterns",
        ttl_seconds: null,
        auto_promote: true,
        promotion_governance: "none",
      },
    ],
    projection_fields: [
      { field: "name", label: "Name", display: "text" },
      { field: "role", label: "Role", display: "text" },
      { field: "team", label: "Team", display: "text" },
      { field: "github_handle", label: "GitHub", display: "text" },
    ],
  },
};

// ─── Definition Registry ────────────────────────────────────────────────────

/**
 * Registry of all operational definitions.
 * Indexed by canonical_type + context (industry or department).
 */
export const OPERATIONAL_DEFINITIONS: Record<string, Record<string, OperationalDefinition>> = {
  Organization: ORGANIZATION_DEFINITIONS,
  Person: PERSON_DEFINITIONS,
};

/**
 * Get the operational definition for a canonical type in a given context.
 *
 * @param canonical_type The root concept (e.g., "Organization")
 * @param context The context key (industry or department, e.g., "saas", "CUSTOMER_SUCCESS")
 * @returns The operational definition, or undefined if not found
 */
export function getOperationalDefinition(
  canonical_type: EntityType,
  context: string
): OperationalDefinition | undefined {
  const definitions = OPERATIONAL_DEFINITIONS[canonical_type];
  if (!definitions) return undefined;

  // Try exact match first
  if (definitions[context]) return definitions[context];

  // Try case-insensitive match
  const lowerContext = context.toLowerCase();
  for (const [key, def] of Object.entries(definitions)) {
    if (key.toLowerCase() === lowerContext) return def;
  }

  return undefined;
}

/**
 * Get all available contexts for a canonical type.
 */
export function getAvailableContexts(canonical_type: EntityType): string[] {
  const definitions = OPERATIONAL_DEFINITIONS[canonical_type];
  if (!definitions) return [];
  return Object.keys(definitions);
}

/**
 * Resolve the operational definition for a tenant based on their identity.
 *
 * Uses the adaptive resolver's output (domain + industry) to select
 * the appropriate operational definition.
 */
export function resolveDefinitionForTenant(
  canonical_type: EntityType,
  domain: string,
  industry?: string
): OperationalDefinition | undefined {
  // Industry-specific definition takes precedence
  if (industry) {
    const def = getOperationalDefinition(canonical_type, industry);
    if (def) return def;
  }

  // Fall back to domain-based definition
  const def = getOperationalDefinition(canonical_type, domain);
  if (def) return def;

  // No specific definition found
  return undefined;
}
