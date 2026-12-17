/**
 * Workspace Context Types
 * Tracks what the user is currently viewing and their role
 * Enables proactive capability surfacing and field composition
 */

export interface WorkspaceContext {
  tenant_id: string;
  workspace_id: string;
  user_id: string;
  viewing_role: string; // e.g., "sales_ae", "cs_manager"
  current_entity_id?: string; // What user is viewing
  current_entity_type?: string; // e.g., "lead", "account", "contact"
  last_action?: {
    timestamp: ISO8601String;
    action_name: string; // e.g., "view_entity", "execute_capability"
    entity_id: string;
    capability_id?: string;
  };
}

export interface CompositeField {
  field_id: string;
  field_name: string; // e.g., "email", "website_visitors"
  display_label: string; // "Email Address" / "Monthly Visitors"
  values: FieldValue[]; // Data from multiple sources
  primary_source?: string; // Which source is authoritative
  composition_rule?: "union" | "merge" | "concatenate" | "average";
}

export interface FieldValue {
  source: string; // e.g., "salesforce", "google_analytics", "contentful"
  source_type: "connector" | "calculated";
  value: any;
  confidence?: number; // 0-100
  last_updated?: ISO8601String;
  data_type?: string; // 'string' | 'number' | 'date' | 'array'
}

export interface ProactiveCapability {
  capability_id: string;
  name: string;
  description: string;
  relevance_score: number; // 0-100
  relevance_reason: string; // "Based on lead status" / "You execute this 3x/week"
  suggested_inputs?: Record<string, any>; // Pre-filled form values
  quick_actions: boolean; // Can execute inline in < 2 seconds
  execution_time_estimate?: number; // milliseconds
  requires_approval: boolean; // Needs human review before execution
}

export interface InlineCapabilityRequest {
  capability_id: string;
  entity_id: string;
  entity_type: string;
  inputs: Record<string, any>;
  sync_mode: "real-time" | "deferred"; // Write to tool immediately or queue for approval
}

export interface InlineCapabilityResult {
  success: boolean;
  result?: any;
  error?: string;
  sync_status: "synced" | "pending_approval" | "deferred";
  sync_details?: {
    tool: string;
    synced_at?: ISO8601String;
    approval_required_by?: ISO8601String;
  };
}

export interface EntityDetail {
  entity_id: string;
  entity_type: string;
  display_name: string;
  composite_fields: CompositeField[];
  relationships?: {
    relationship_type: string;
    related_entity_id: string;
    related_display_name: string;
  }[];
  timeline_preview?: {
    event_id: string;
    event_type: string;
    timestamp: ISO8601String;
    description: string;
  }[];
}

export type ISO8601String = string; // ISO 8601 timestamp format
