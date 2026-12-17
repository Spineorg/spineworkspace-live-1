/**
 * Schema AI Types
 *
 * Canonical types for the Schema AI service — the platform layer
 * between Discovery and Capability Registry.
 *
 * v2.0: Added tenant context, dynamic schema generation, multi-agent support.
 */

export interface Env {
  SCHEMA_CACHE: KVNamespace;
  SCHEMA_DB: D1Database;
  AI: Ai;
  ENVIRONMENT: string;
  /** Shared secret the Gateway sends on /schema/versions/*; unset means those routes deny. */
  SCHEMA_AI_INTERNAL_TOKEN?: string;
  }

// ─── Tenant Context ────────────────────────────────────────────

export interface TenantContext {
  tenantId: string;
  industry: IndustryVertical;
  needs: string[];
  goals: string[];
  milestones: Milestone[];
  companySize?: "solo" | "small" | "medium" | "large" | "enterprise";
  region?: string;
  complianceRequirements?: string[];
}

export type IndustryVertical =
  | "saas"
  | "ecommerce"
  | "healthcare"
  | "fintech"
  | "education"
  | "manufacturing"
  | "real-estate"
  | "legal"
  | "consulting"
  | "marketing"
  | "media"
  | "nonprofit"
  | "government"
  | "other";

export interface Milestone {
  id: string;
  name: string;
  targetDate?: string;
  metrics: string[];
  status: "pending" | "in_progress" | "achieved" | "missed";
}

// ─── Schema Generation ─────────────────────────────────────────

export interface SchemaGenerationRequest {
  tenantId: string;
  connectorId: string;
  rawSchema: RawConnectorSchema;
  tenantContext?: TenantContext;
  mode: "infer" | "register" | "drift-check" | "adapt" | "generate";
}

export interface RawConnectorSchema {
  connectorId: string;
  schemaType: "openapi" | "graphql" | "json-schema" | "raw-objects" | "unknown";
  schema: unknown;
  sampleData?: unknown[];
}

export interface NormalizedSchemaResult {
  connectorId: string;
  tenantId: string;
  entityTypes: NormalizedEntityType[];
  capabilities: NormalizedCapability[];
  confidence: number;
  adaptedFor?: TenantContext;
}

export interface NormalizedEntityType {
  name: string;
  sourceName: string;
  category: "core" | "relationship" | "activity" | "metric" | "document";
  fields: NormalizedField[];
  primaryKey: string[];
  relationships: EntityRelationship[];
  confidence: number;
  lifecycleEvents?: LifecycleEvent[];
  industryRelevance?: number;
  governanceState?: "staging" | "approved";
  confidenceState?: "high_confidence" | "medium_confidence" | "low_confidence";
  reviewRequired?: boolean;
  lossyWarnings?: string[];
  bridgeKeyMappings?: Record<string, string>;
  redactionsApplied?: number;
}

export interface NormalizedField {
  canonical: string;
  sources: string[];
  spineType: "text" | "integer" | "real" | "blob" | "timestamp" | "json";
  role: FieldRole;
  required: boolean;
  description?: string;
  semanticCanonical?: string;
  bridgeKeyTarget?: string;
  confidence?: number;
  lossyWarning?: string;
}

export type FieldRole =
  | "identity"
  | "score"
  | "status"
  | "category"
  | "monetary"
  | "temporal"
  | "recency"
  | "count"
  | "text"
  | "reference";

export interface NormalizedCapability {
  name: string;
  intent: "read" | "write" | "search" | "sync" | "analyze" | "compose";
  targetType: string;
  sourceOperations: string[];
  inputs: Record<string, string>;
  outputs: Record<string, string>;
  policy: CapabilityPolicy;
}

export interface CapabilityPolicy {
  requiresApproval: boolean;
  requiredRoles: string[];
  sensitivityLevel: "low" | "medium" | "high";
}

export interface EntityRelationship {
  targetEntity: string;
  type: "belongs_to" | "has_many" | "references" | "extends";
  foreignKey?: string;
}

// ─── Lifecycle Events ──────────────────────────────────────────

export interface LifecycleEvent {
  id: string;
  name: string;
  entityType: string;
  trigger: EventTrigger;
  actions: EventAction[];
  conditions: EventCondition[];
  priority: "low" | "medium" | "high" | "critical";
  industrySpecific: boolean;
}

export interface EventTrigger {
  type: "field_change" | "time_based" | "relationship" | "threshold" | "manual";
  field?: string;
  operator?: "eq" | "neq" | "gt" | "lt" | "contains" | "changed";
  value?: unknown;
  schedule?: string;
}

export interface EventAction {
  type: "notify" | "update" | "create" | "route" | "score" | "automate";
  target: string;
  parameters: Record<string, unknown>;
}

export interface EventCondition {
  field: string;
  operator: "eq" | "neq" | "gt" | "lt" | "exists" | "not_exists";
  value?: unknown;
}

// ─── Drift ─────────────────────────────────────────────────────

export interface DriftReport {
  connectorId: string;
  detectedAt: string;
  addedFields: FieldDrift[];
  removedFields: FieldDrift[];
  modifiedFields: FieldDrift[];
  addedEntities: string[];
  removedEntities: string[];
}

export interface FieldDrift {
  entityType: string;
  fieldName: string;
  change: "added" | "removed" | "type-changed" | "role-changed";
  previous?: unknown;
  current?: unknown;
}

export interface SchemaSnapshot {
  connectorId: string;
  tenantId: string;
  entityTypes: NormalizedEntityType[];
  timestamp: string;
}

// ─── Multi-Agent ───────────────────────────────────────────────

export interface SchemaAgentResult {
  agentId: string;
  agentType: "normalizer" | "adapter" | "validator" | "composer";
  output: NormalizedSchemaResult;
  confidence: number;
  reasoning: string;
}

export interface SchemaGenerationPlan {
  tenantId: string;
  connectorId: string;
  steps: SchemaAgentStep[];
  estimatedConfidence: number;
}

export interface SchemaAgentStep {
  agentId: string;
  agentType: string;
  input: unknown;
  output: unknown;
  confidence: number;
  duration: number;
}
