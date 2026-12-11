/**
 * Operational Business Schema — Real Ground Truth Data Models
 *
 * Implements the concrete business fields directly from the v0-core and flow-a migrations:
 * - 002_create_interactions_table.sql (Interactions / AI Chat / Browser)
 * - 003_create_documents_table.sql (Knowledge Base Documents)
 * - 004_create_tasks_table.sql (Actionable Tasks)
 * - 005_create_calendar_events_table.sql (Calendar Events & Meetings)
 * - 005-neon-neutron-tam-tables.sql (Neutron Browser Captures & TAM CS Lens)
 * - 006_create_emails_table.sql (Emails: Sender, Recipient, Body, Attachments)
 * - 006-spend-insights-tables.sql (Spend Insights Snapshots)
 * - 007_create_drive_files_table.sql (Files / Drive Storage)
 * - 008_create_activities_table.sql (Activity Stream)
 * - 008-ha-dr-tables.sql (Outbox Events & Audit Log)
 * - 009_create_metrics_table.sql (Business Metrics & KPIs)
 * - 012_create_webhooks_table.sql (Incoming Webhook Payloads)
 * - 013_create_services_schema.sql (Clients, Projects, Subscriptions, Revenue)
 * - 015_create_products_table.sql (Product / Service Catalog)
 * - 017_create_crm_schema.sql (Leads, Campaigns, Deals, Lead Activities, Sync)
 * - 019_create_brainstorming_layer.sql (Brainstorm Sessions & AI Insights)
 * - 021_create_strategic_layer.sql (Company Values, Tools Registry, Business Goals, ROI)
 * - 023_create_website_manager.sql (Pages, Forms, Submissions, Visitors, Funnel)
 * - 025_create_slack_discord_tables.sql (Slack/Discord Messages, Channels, Users)
 * - 027_create_connectors_table.sql (OAuth Provider Connections)
 * - 028_create_admin_schema.sql (Audit Logs, System Settings, Policies)
 * - 030_create_billing_schema.sql (Plans, Invoices, Payments, Entitlements)
 * - 034_create_admin_dashboard_tables.sql (Tenants, Platform Stats, Release Control)
 *
 * NO generic metadata replacements for real business fields.
 */

// ─── 1. Email Communication (006_create_emails_table.sql) ───────────────────

export type EmailFolder = "inbox" | "sent" | "archive" | "trash" | "spam";

export interface SpineAttachment {
  filename: string;
  mime_type: string;
  size_bytes: number;
  url?: string;
  attachment_id?: string;
}

export interface SpineEmail {
  id: string;
  subject: string;
  sender_name: string;
  sender_email: string;
  recipient_emails?: string[];
  cc_emails?: string[];
  bcc_emails?: string[];
  preview: string;
  body: string;
  body_html?: string;
  folder: EmailFolder;
  is_read: boolean;
  is_starred: boolean;
  has_attachments: boolean;
  attachments?: SpineAttachment[];
  thread_id?: string;
  message_id?: string;
  in_reply_to?: string;
  received_at: string;
  created_at?: string;
  // Extracted Business Context
  extracted_sentiment?: "positive" | "neutral" | "negative";
  extracted_intent?: "inquiry" | "complaint" | "purchase_interest" | "renewal" | "escalation";
  extracted_action_items?: string[];
  account_id?: string;
  lead_id?: string;
}

// ─── 2. Chat & Messaging (025_create_slack_discord_tables.sql) ───────────────

export type ChatPlatform = "slack" | "discord" | "teams" | "whatsapp";
export type ChatChannelType = "public" | "private" | "dm" | "thread";

export interface ChatReaction {
  emoji: string;
  count: number;
  users: string[];
}

export interface SpineChatMessage {
  id: string;
  platform: ChatPlatform;
  platform_id: string; // Slack ts or Discord message id
  channel_id: string;
  channel_name: string;
  guild_id?: string; // Discord server ID
  team_id?: string; // Slack workspace ID
  user_id: string;
  user_name: string;
  user_email?: string;
  content: string;
  thread_id?: string;
  is_bot: boolean;
  attachments: SpineAttachment[];
  reactions: ChatReaction[];
  sent_at: string;
  created_at?: string;
  // Extracted Context
  mentions?: string[];
  extracted_tasks?: Array<{ title: string; assignee?: string; due_date?: string }>;
  urgency?: "low" | "medium" | "high" | "blocker";
}

export interface SpineChatChannel {
  id: string;
  platform: ChatPlatform;
  platform_id: string;
  name: string;
  type: ChatChannelType;
  guild_id?: string;
  team_id?: string;
  topic?: string;
  member_count: number;
  is_archived: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SpineChatUser {
  id: string;
  platform: ChatPlatform;
  platform_id: string;
  username: string;
  display_name?: string;
  email?: string;
  avatar_url?: string;
  is_bot: boolean;
  is_admin: boolean;
  status?: string;
  timezone?: string;
}

// ─── 3. Calendar Events & Meetings (005_create_calendar_events_table.sql) ────

export type CalendarEventType = "meeting" | "call" | "focus" | "break" | "reminder";

export interface SpineCalendarEvent {
  id: string;
  title: string;
  description?: string;
  event_type: CalendarEventType;
  start_time: string;
  end_time: string;
  duration_minutes?: number;
  location?: string;
  meeting_url?: string;
  attendees: string[]; // email addresses or full names
  organizer?: string;
  color?: string;
  is_all_day: boolean;
  recurrence_rule?: string; // iCal RRULE format
  // Extracted Meeting Business Insights
  recording_url?: string;
  transcript_summary?: string;
  action_items?: string[];
  account_id?: string;
  deal_id?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 4. Documents & Knowledge Base (003_create_documents_table.sql) ──────────

export type DocumentCategory =
  | "strategy"
  | "sales"
  | "marketing"
  | "operations"
  | "delivery"
  | "finance"
  | "hr"
  | "product"
  | "technology";

export interface SpineDocument {
  id: string;
  title: string;
  content: string;
  category: DocumentCategory;
  description?: string;
  icon?: string;
  is_starred: boolean;
  view_count: number;
  author?: string;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
}

// ─── 5. Tasks & Work Items (004_create_tasks_table.sql) ──────────────────────

export type OperationalTaskPriority = "high" | "medium" | "low" | "urgent";
export type OperationalTaskStatus = "todo" | "in_progress" | "done" | "blocked" | "cancelled";

export interface SpineTask {
  id: string;
  title: string;
  description?: string;
  priority: OperationalTaskPriority;
  status: OperationalTaskStatus;
  due_date?: string;
  assignee?: string;
  tags: string[];
  account_id?: string;
  project_id?: string;
  source_tool?: "asana" | "jira" | "linear" | "todoist" | "manual";
  source_id?: string;
  completed_at?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 6. Drive & Cloud Files (007_create_drive_files_table.sql) ───────────────

export type DriveFileType =
  | "document"
  | "spreadsheet"
  | "presentation"
  | "image"
  | "pdf"
  | "folder"
  | "video"
  | "audio";

export interface SpineDriveFile {
  id: string;
  name: string;
  file_type: DriveFileType;
  mime_type?: string;
  size_bytes?: number;
  parent_folder_id?: string;
  file_url?: string;
  thumbnail_url?: string;
  is_starred: boolean;
  is_shared: boolean;
  shared_with: string[];
  content_preview?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 7. Business Metrics & KPIs (009_create_metrics_table.sql) ───────────────

export type MetricUnit = "currency" | "count" | "percentage" | "score" | "duration";
export type ChangeDirection = "up" | "down" | "neutral";

export interface SpineMetric {
  id: string;
  metric_name: string; // "mrr", "pipeline", "revenue", "active_projects", "leads", "nps"
  metric_value: number;
  metric_unit: MetricUnit;
  currency?: string; // "INR", "USD", "EUR"
  period_start?: string;
  period_end?: string;
  change_percentage?: number;
  change_direction?: ChangeDirection;
  recorded_at: string;
}

// ─── 8. CRM Leads (017_create_crm_schema.sql) ────────────────────────────────

export type LeadStatus = "new" | "contacted" | "qualified" | "unqualified" | "converted" | "lost";

export interface SpineLead {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  title?: string;
  linkedin_url?: string;
  website?: string;
  status: LeadStatus;
  source?: string; // "linkedin", "referral", "website", "event", "cold_outreach", "hubspot"
  source_detail?: string;
  score: number; // 0 to 100
  assigned_to?: string;
  assigned_at?: string;
  converted_to_client_id?: string;
  converted_at?: string;
  // External ids are source-generic: `source` names the connector, `external_id`
  // carries that source's id (GATE-08: no provider-named canonical columns).
  external_source?: string;
  external_id?: string;
  tags: string[];
  notes?: string;
  last_contacted_at?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 9. CRM Deals & Opportunities (017_create_crm_schema.sql) ────────────────

export type DealStage =
  | "discovery"
  | "qualification"
  | "proposal"
  | "negotiation"
  | "closed_won"
  | "closed_lost";

export interface SpineDealRecord {
  id: string;
  name: string;
  lead_id?: string;
  client_id?: string;
  product_id?: string;
  stage: DealStage;
  value: number;
  currency: string;
  probability: number; // 0 to 100
  expected_close_date?: string;
  actual_close_date?: string;
  assigned_to?: string;
  source?: string;
  notes?: string;
  lost_reason?: string;
  // Source-generic external id (GATE-08: no provider-named canonical columns).
  external_source?: string;
  external_id?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 10. Campaigns & Marketing (017_create_crm_schema.sql) ───────────────────

export type CampaignType =
  | "email"
  | "linkedin"
  | "ads"
  | "content"
  | "webinar"
  | "event"
  | "referral"
  | "cold_outreach"
  | "social"
  | "product_launch"
  | "outbound"
  | "community"
  | "beta";

export type CampaignStatus = "draft" | "scheduled" | "active" | "paused" | "completed" | "archived";

export interface SpineCampaignRecord {
  id: string;
  name: string;
  description?: string;
  type: CampaignType;
  status: CampaignStatus;
  target_audience?: string;
  channel?: string;
  start_date?: string;
  end_date?: string;
  budget?: number;
  currency: string;
  sent_count: number;
  opened_count: number;
  clicked_count: number;
  leads_generated: number;
  conversions: number;
  revenue_generated: number;
  // Source-generic external id (GATE-08: no provider-named canonical columns).
  external_source?: string;
  external_id?: string;
  tags: string[];
  created_at?: string;
  updated_at?: string;
}

// ─── 11. Lead Activities (017_create_crm_schema.sql) ─────────────────────────

export type LeadActivityType =
  | "email_sent"
  | "email_opened"
  | "email_clicked"
  | "email_replied"
  | "call_made"
  | "call_received"
  | "voicemail"
  | "meeting_scheduled"
  | "meeting_completed"
  | "meeting_cancelled"
  | "linkedin_connection"
  | "linkedin_message"
  | "linkedin_viewed"
  | "website_visit"
  | "form_submission"
  | "document_viewed"
  | "note_added"
  | "task_created"
  | "status_changed"
  | "score_changed";

export interface SpineLeadActivity {
  id: string;
  lead_id: string;
  type: LeadActivityType;
  subject?: string;
  description?: string;
  campaign_id?: string;
  performed_by?: string;
  created_at: string;
}

// ─── 12. Revenue & Transactions (013 & 017 migrations) ───────────────────────

export type RevenueTransactionType =
  | "service"
  | "subscription"
  | "product"
  | "workshop"
  | "certification"
  | "payment"
  | "refund";

export type OperationalPaymentStatus =
  | "pending"
  | "paid"
  | "overdue"
  | "cancelled"
  | "completed"
  | "failed"
  | "refunded";

export interface SpineRevenueTransaction {
  id: string;
  client_id?: string;
  project_id?: string;
  subscription_id?: string;
  product_id?: string;
  service_id?: string;
  tier?: number;
  amount: number;
  currency: string;
  type: RevenueTransactionType;
  invoice_number?: string;
  invoice_date?: string;
  payment_date?: string;
  payment_status: OperationalPaymentStatus;
  stripe_id?: string;
  razorpay_id?: string;
  description?: string;
  notes?: string;
  transaction_date?: string;
  created_at?: string;
}

// ─── 13. Clients & Accounts (013_create_services_schema.sql) ─────────────────

export type ClientStatus = "prospect" | "active" | "churned" | "paused" | "onboarding";
export type CompanySize = "startup" | "smb" | "mid-market" | "enterprise";

export interface SpineClient {
  id: string;
  company_name: string;
  contact_name?: string;
  email?: string;
  phone?: string;
  industry?: string;
  company_size?: CompanySize;
  status: ClientStatus;
  source?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 14. Projects & Engagements (013_create_services_schema.sql) ─────────────

export type ProjectStatus =
  | "discovery"
  | "proposal"
  | "negotiation"
  | "active"
  | "in_progress"
  | "completed"
  | "cancelled";

export type ProjectStage = "audit" | "implementation" | "support" | "optimization";
export type BillingType = "fixed" | "monthly" | "milestone" | "hourly";

export interface SpineProject {
  id: string;
  client_id: string;
  service_id?: string;
  name: string;
  description?: string;
  status: ProjectStatus;
  stage?: ProjectStage;
  start_date?: string;
  end_date?: string;
  contract_value?: number;
  currency: string;
  billing_type?: BillingType;
  health_score?: number; // 1 to 10
  owner?: string;
  team_members?: string[];
  tags: string[];
  created_at?: string;
  updated_at?: string;
}

// ─── 15. Subscriptions (013_create_services_schema.sql) ──────────────────────

export interface SpineSubscription {
  id: string;
  client_id: string;
  service_id?: string;
  plan_name: string;
  modules: string[]; // ["template_forge_ai", "normalize_ai", "cs_automation_hub"]
  mrr: number;
  arr?: number;
  currency: string;
  status: "trial" | "active" | "paused" | "cancelled";
  billing_cycle: "monthly" | "quarterly" | "yearly";
  start_date: string;
  renewal_date?: string;
  cancellation_date?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 16. Products & Services Catalog (013 & 015 migrations) ──────────────────

export interface SpineProductCatalogItem {
  id: string;
  name: string;
  description?: string;
  tier: number; // 1 to 6
  tier_name: string;
  category?: string;
  pricing_model: "fixed" | "monthly" | "yearly" | "custom" | "free" | "one-time" | "usage";
  price_min?: number;
  price_max?: number;
  currency: string;
  is_featured: boolean;
  is_active: boolean;
  icon?: string;
  color?: string;
  features: string[];
  deliverables: string[];
  ideal_for?: string;
  external_url?: string;
  sort_order?: number;
}

// ─── 17. Brainstorming & AI Ideation (019_create_brainstorming_layer.sql) ────

export interface SpineBrainstormSession {
  id: string;
  title: string;
  description?: string;
  participants: string[];
  session_type: "general" | "product" | "marketing" | "sales" | "strategy";
  status: "active" | "archived" | "implemented";
  context: string; // Full conversation / ideation text
  key_insights: string[];
  action_items: string[];
  source: string; // "manual", "slack", "notion", "webhooks"
  source_url?: string;
  session_date?: string;
  created_at?: string;
  updated_at?: string;
}

export interface SpineBrainstormInsight {
  id: string;
  session_id: string;
  insight_type:
    | "task"
    | "blog_post"
    | "linkedin_post"
    | "email_campaign"
    | "pipeline_update"
    | "knowledge_article";
  title: string;
  content: string;
  priority: OperationalTaskPriority;
  status: "pending" | "scheduled" | "published" | "completed" | "cancelled";
  confidence_score: number; // 0.00 to 1.00
  target_date?: string;
  assigned_to?: string;
  executed_at?: string;
  result_id?: string;
  result_type?: "task" | "document" | "campaign" | "deal";
  created_at?: string;
}

export interface SpineDailyInsight {
  id: string;
  insight_date: string;
  summary: string;
  key_actions: string[];
  metrics_snapshot: Record<string, unknown>;
  brainstorm_count: number;
  tasks_created: number;
  content_generated: number;
  pipeline_updates: number;
  created_at?: string;
}

// ─── 18. Website & Conversion Funnel (023_create_website_manager.sql) ────────

export interface SpineWebsitePage {
  id: string;
  title: string;
  slug: string;
  page_type: "page" | "blog" | "landing" | "service";
  status: "draft" | "published" | "scheduled" | "archived";
  content?: string;
  meta_title?: string;
  meta_description?: string;
  featured_image?: string;
  views: number;
  unique_visitors: number;
  avg_time_on_page: number; // seconds
  bounce_rate: number; // percentage
  conversions: number;
  seo_score: number;
  published_at?: string;
}

export interface SpineWebsiteVisitor {
  id: string;
  visitor_id: string;
  first_visit: string;
  last_visit: string;
  total_visits: number;
  total_pageviews: number;
  total_time_seconds: number;
  lead_id?: string;
  client_id?: string;
  email?: string;
  name?: string;
  company?: string;
  country?: string;
  device_type?: string;
  browser?: string;
  first_referrer?: string;
  first_utm_source?: string;
  first_utm_campaign?: string;
  lifecycle_stage: "visitor" | "subscriber" | "lead" | "mql" | "sql" | "customer";
  // Source-generic external id (GATE-08: no provider-named canonical columns).
  external_source?: string;
  external_id?: string;
}

export interface SpineConversionFunnelStep {
  id: string;
  visitor_id: string;
  stage: "visit" | "engaged" | "form_submit" | "lead" | "mql" | "sql" | "opportunity" | "customer";
  previous_stage?: string;
  page_id?: string;
  form_id?: string;
  lead_id?: string;
  deal_id?: string;
  client_id?: string;
  source?: string;
  campaign?: string;
  revenue_attributed: number;
  converted_at: string;
}

// ─── 19. Tools Registry & ROI Tracking (021_create_strategic_layer.sql) ──────

export interface SpineToolRegistration {
  id: string;
  name: string;
  description?: string;
  category:
    | "crm"
    | "sales"
    | "analytics"
    | "productivity"
    | "marketing"
    | "development"
    | "internal";
  tool_type: "saas" | "internal" | "api" | "extension";
  vendor: string;
  url?: string;
  status: "active" | "inactive" | "evaluating" | "deprecated";
  integration_status: "connected" | "partial" | "not_connected";
  api_connected: boolean;
  monthly_cost: number;
  currency: string;
  used_by: string[];
  features: string[];
}

export interface SpineBusinessGoal {
  id: string;
  title: string;
  description?: string;
  goal_type: "revenue" | "product" | "customer" | "growth";
  period_type: "quarterly" | "annual" | "monthly";
  period_start: string;
  period_end: string;
  target_value: number;
  current_value: number;
  target_unit: "currency" | "percentage" | "number";
  currency: string;
  status: "active" | "achieved" | "missed" | "at_risk";
  progress: number; // percentage 0 to 100
  owner: string;
  priority: "high" | "medium" | "low";
}

export interface SpineRoiTracking {
  id: string;
  entity_type: "campaign" | "tool" | "initiative" | "project";
  entity_id: string;
  entity_name: string;
  period_start: string;
  period_end: string;
  investment: number;
  revenue_generated: number;
  leads_generated: number;
  deals_closed: number;
  customers_acquired: number;
  roi_percentage: number;
  notes?: string;
}

// ─── 20. OAuth Connectors (027_create_connectors_table.sql) ──────────────────

export type ConnectorProvider =
  | "slack"
  | "discord"
  | "github"
  | "notion"
  | "hubspot"
  | "google"
  | "stripe"
  | "razorpay"
  | "asana"
  | "pipedrive"
  | "zendesk"
  | "linear";

export interface SpineConnector {
  id: string;
  user_id: string;
  provider: ConnectorProvider;
  status: "connected" | "disconnected" | "error" | "pending";
  token_type?: string;
  expires_at?: string;
  provider_user_id?: string;
  provider_workspace_id?: string;
  provider_workspace_name?: string;
  scopes: string[];
  sync_enabled: boolean;
  last_sync_at?: string;
  sync_error?: string;
  created_at?: string;
  updated_at?: string;
}

// ─── 21. TAM Customer Success Lens (005-neon-neutron-tam-tables.sql) ─────────

export type TamRagStatus = "Red" | "Amber" | "Green";

export interface SpineTamAccount {
  id: string;
  workspace_id: string;
  name: string;
  segment?: string;
  rag_status: TamRagStatus;
  technical_score: number;
  adoption_score: number;
  arr: number;
  renewal_date?: string;
  renewal_risk: "Low" | "Medium" | "High";
  renewal_revenue: number;
  athr_percentage: number;
  created_at?: string;
  updated_at?: string;
}

export interface SpineTamEnvironment {
  id: string;
  tam_account_id: string;
  name: string;
  apis_count: number;
  messages_per_day: number;
  vcore_util_pct: number;
  last_seen?: string;
}

export interface SpineTamEscalation {
  id: string;
  tam_account_id: string;
  severity: "Low" | "Medium" | "High" | "Critical";
  title: string;
  description?: string;
  opened_at: string;
  closed_at?: string;
  status: "Open" | "In_Progress" | "Resolved" | "Closed";
  assigned_to?: string;
  tasks_done: number;
  tasks_total: number;
}

// ─── 22. Neutron Browser Read (005-neon-neutron-tam-tables.sql) ──────────────

export interface SpineNeutronTab {
  id: string;
  user_id: string;
  url: string;
  title?: string;
  domain?: string;
  favicon_url?: string;
  visited_at: string;
}

export interface SpineNeutronStorage {
  id: string;
  user_id: string;
  key: string;
  value_hash_sha256: string;
  source: string;
  captured_at: string;
}

export interface SpineNeutronClipboard {
  id: string;
  user_id: string;
  type: "text" | "html" | "image";
  snippet_hash_sha256: string;
  length_bytes?: number;
  captured_at: string;
}

// ─── 23. Spend Insights & Subscriptions (006 & 030 migrations) ───────────────

export interface SpineSpendInsightsSnapshot {
  id: string;
  org_id: string;
  total_spend: number;
  mrr: number;
  arr: number;
  active_subscriptions: number;
  churn_rate: number;
  insights: Array<{
    category: string;
    description: string;
    impact_amount?: number;
    recommendation?: string;
  }>;
  period_start: string;
  period_end: string;
  created_at: string;
}

export interface SpineBillingPlan {
  id: string;
  code: "starter" | "pro-monthly" | "pro-yearly" | "enterprise" | string;
  name: string;
  description?: string;
  currency: string;
  price_cents: number;
  interval: "monthly" | "yearly";
  is_active: boolean;
  features: Array<{ name: string; included: boolean }>;
}

export interface SpineBillingInvoice {
  id: string;
  org_id: string;
  subscription_id?: string;
  amount_cents: number;
  currency: string;
  status: "draft" | "open" | "paid" | "void";
  due_at?: string;
  paid_at?: string;
  line_items: Array<{ description: string; amount_cents: number; quantity?: number }>;
  corr_id?: string;
  created_at: string;
}

export interface SpineEntitlement {
  id: string;
  org_id: string;
  key: string; // e.g. "max_workflows", "max_integrations", "rag_quota_tokens_month"
  value: unknown;
  source: "plan" | "promo" | "manual";
  expires_at?: string;
}
