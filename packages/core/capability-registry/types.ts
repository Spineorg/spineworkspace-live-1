/**
 * Capability Registry Types
 * Defines the schema for all 200+ organizational capabilities
 * Each capability describes what it does, who can invoke it, what data it needs, and what it outputs
 */

export enum CapabilityDomain {
  REVENUE = "revenue",
  CSM = "csm",
  FINANCE = "finance",
  PEOPLE = "people",
  OPERATIONS = "operations",
  MARKETING = "marketing",
}

export enum CapabilityState {
  PENDING = "pending",
  AI_PROCESSING = "ai_processing",
  HUMAN_REVIEW = "human_review",
  EXECUTION = "execution",
  COMPLETED = "completed",
  FAILED = "failed",
}

export enum HandlerType {
  AI = "ai",
  HUMAN = "human",
  SYSTEM = "system",
  HYBRID = "hybrid", // AI recommendation → human approval → system execution
}

export interface CapabilityStep {
  id: string;
  name: string;
  description: string;
  handler: HandlerType;
  ai_model?: string; // e.g., 'gpt-4', 'claude-3'
  ai_prompt?: string;
  requires_approval?: boolean;
  timeout_ms?: number;
}

export interface CapabilityPermission {
  role: string; // 'revenue-leader', 'sales-rep', 'csm', 'finance-admin'
  can_invoke: boolean;
  can_approve?: boolean;
  can_execute?: boolean;
  data_access_level?: "own" | "team" | "org"; // What data can they see/modify
}

export interface CapabilityDataRequirement {
  entity_type: string; // 'Account', 'Opportunity', 'Contact'
  fields: string[]; // ['name', 'arr', 'health_score']
  must_exist: boolean;
}

export interface CapabilitySignalRequirement {
  signal_type: string; // 'risk', 'opportunity', 'engagement'
  time_window_days?: number;
  threshold?: number;
}

export interface CapabilityOutput {
  type: string; // 'opportunity', 'task', 'notification', 'report'
  fields: Record<string, string>; // fieldName -> fieldType
  destinations?: string[]; // 'salesforce', 'timeline', 'user_notification'
}

export interface CapabilityDefinition {
  // Identity
  id: string; // 'sell-deal', 'monitor-health', 'collect-payment'
  name: string;
  description: string;
  domain: CapabilityDomain;

  // Workflow
  steps: CapabilityStep[];
  parallel_allowed?: boolean; // can steps run in parallel?
  requires_handoff?: string[]; // ['onboard-customer', 'create-project']

  // Data & Context
  requires_data: CapabilityDataRequirement[];
  requires_signals?: CapabilitySignalRequirement[];
  context_enrichment?: string[]; // 'recent-interactions', 'competitor-intel', 'ai-sentiment'

  // Permissions & Access
  permissions: CapabilityPermission[];
  requires_audit: boolean;
  requiresApproval?: boolean;

  // Output
  produces: CapabilityOutput;

  // Metrics
  typical_duration_ms?: number;
  success_rate_target?: number;
  human_approval_rate_target?: number;

  // AI Configuration
  ai_confidence_threshold?: number; // 0-1, if below this require human review
  ai_override_allowed?: boolean;

  // Versioning
  version: string;
  created_at: Date;
  updated_at: Date;
}

export interface CapabilityRegistry {
  capabilities: Map<string, CapabilityDefinition>;

  // Query methods
  getCapability(id: string): CapabilityDefinition | undefined;
  listByDomain(domain: CapabilityDomain): CapabilityDefinition[];
  listAvailableFor(role: string): CapabilityDefinition[];
  search(query: string): CapabilityDefinition[];

  // Validation
  canInvoke(capabilityId: string, userId: string, role: string): boolean;
  validateInput(capabilityId: string, data: Record<string, any>): string[] | null; // returns errors
}

export interface CapabilityInvocation {
  id: string; // unique execution ID
  capability_id: string;
  invoked_by: string; // user ID
  invoked_at: Date;

  state: CapabilityState;
  context: Record<string, any>; // all context assembled for this execution

  current_step?: string;
  step_results: Record<string, any>; // results from each step

  error?: string;
  error_trace?: string;

  completed_at?: Date;
  duration_ms?: number;

  // Handoff tracking
  assigned_to?: string; // if routed to human
  approved_at?: Date;
  approved_by?: string;
}

// ─── Aliases for consumers ────────────────────────────────────────────
export type Capability = CapabilityDefinition;
export type ExecutionContext = Record<string, any>;
export type ExecutionResult = Record<string, any>;
export type ExecutionHandler = HandlerType;
