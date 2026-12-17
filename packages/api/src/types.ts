export interface Env {
  DB: D1Database;
  AI: Ai;
  ANTHROPIC_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  ENVIRONMENT: string;
  JWT_SECRET?: string;
  // Webhook secrets
  HUBSPOT_CLIENT_SECRET?: string;
  LINKEDIN_CLIENT_SECRET?: string;
  CANVA_WEBHOOK_SECRET?: string;
  SALESFORCE_SECURITY_TOKEN?: string;
  PIPEDRIVE_WEBHOOK_TOKEN?: string;
  META_VERIFY_TOKEN?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  // Billing & checkout
  CHECKOUT_RETURN_URL?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  RAZORPAY_PLAN_ID?: string;
  PHONEPE_WEBHOOK_SECRET?: string;
  CASHFREE_WEBHOOK_SECRET?: string;
}

export type EntityType =
  | "project"
  | "task"
  | "customer"
  | "opportunity"
  | "document"
  | "note"
  | "metric"
  | "event"
  | "lead" // CRM leads from webhooks
  | "contact" // CRM contacts
  | "deal" // Sales deals
  | "team_member"
  | "compliance"
  | "rnd";

// Webhook source providers
export type WebhookSource =
  | "hubspot"
  | "salesforce"
  | "pipedrive"
  | "linkedin"
  | "canva"
  | "google_ads"
  | "meta"
  | "whatsapp"
  | "razorpay"
  | "stripe"
  | "github"
  | "todoist"
  | "notion"
  | "coda"
  | "slack"
  | "linear"
  | "shopify"
  | "manual";

export type EntityStatus = "active" | "completed" | "archived" | "blocked" | "pending";
export type Priority = "low" | "medium" | "high" | "urgent";

export interface Entity {
  id: string;
  type: EntityType;
  title: string;
  description?: string;
  status: EntityStatus;
  priority: Priority;
  category?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  parent_id?: string;
  owner?: string;
  source?: string;
  source_id?: string;
  due_date?: string;
  created_at: string;
  updated_at: string;
}

export interface Metric {
  id: string;
  key: string;
  value: number;
  unit?: string;
  category: string;
  period?: string;
  period_start?: string;
  period_end?: string;
  created_at: string;
}

export interface Activity {
  id: string;
  entity_id?: string;
  action: string;
  actor?: string;
  details?: Record<string, unknown>;
  created_at: string;
}

export interface Integration {
  id: string;
  name: string;
  type: string;
  status: string;
  last_sync?: string;
  created_at: string;
}

export interface AICommand {
  id: string;
  input: string;
  intent?: string;
  entities_affected?: string[];
  response?: string;
  success: boolean;
  created_at: string;
}

export interface CommandResult {
  intent: string;
  action?: string;
  entities?: Entity[];
  metrics?: Metric[];
  message: string;
  data?: unknown;
}

export interface OnboardingSession {
  id: string;
  user_id: string;
  tenant_id: string;
  status: "in_progress" | "completed" | "abandoned";
  current_step: number;
  completed_steps: number[];
  payload: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface TenantSpineConfig {
  tenant_id: string;
  industry?: string;
  department?: string;
  sub_role?: string;
  user_type?: string;
  company_size?: string;
  enabled_entities?: string[];
  north_star_metric?: string;
  schema_version: string;
  governance_posture?: Record<string, unknown>;
  twin_greeting_id?: string;
  onboarding_complete: number;
  created_at: string;
  updated_at: string;
}

export interface RBACUser {
  user_id: string;
  tenant_id: string;
  role_id: string;
  level?: string;
  scope?: string;
  created_at: string;
}

export interface RBACRole {
  role_id: string;
  tenant_id: string;
  name?: string;
  capabilities?: string[];
  inherits?: string[];
  created_at: string;
}

export interface RBACPermission {
  perm_id: string;
  name?: string;
  scope?: string;
  gate_posture?: string;
}
