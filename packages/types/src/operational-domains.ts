/**
 * Operational Domains: Functional lenses over the shared continuity platform.
 *
 * Each domain defines:
 * 1. The functional category (Sales, CS, Finance, etc.)
 * 2. Which connectors feed it (Apollo, Freshsales, Gmail, Razorpay, etc.)
 * 3. Which capabilities are possible (Qualify Lead, Advance Deal, Forecast, etc.)
 * 4. Which business objects it operates on (Lead, Opportunity, Account, Contact)
 * 5. Merge fields that make cross-connector data coherent
 */

import { z } from "zod";

/**
 * OperationalDomain: A functional lens on the platform.
 * Defines what data, capabilities, and connectors matter for a specific role/function.
 */
export const OperationalDomainSchema = z.object({
  id: z.string(), // "sales-win", "cs-grow", "finance-collect"
  name: z.string(), // "Sales", "Customer Success", "Finance"
  functional_category: z.enum([
    "sales",
    "cs",
    "support",
    "finance",
    "marketing",
    "engineering",
    "people",
    "legal",
    "ops",
  ]),
  description: z.string(),
  icon: z.string(), // emoji or icon name

  // Which connectors this domain activates
  active_connectors: z.array(
    z.object({
      system: z.string(), // "freshsales", "apollo", "gmail", "razorpay"
      role: z.enum(["primary", "secondary", "signal"]), // primary=main data, secondary=enrichment, signal=monitoring
      required: z.boolean().default(false),
    })
  ),

  // Which business objects this domain operates on
  business_objects: z.array(
    z.object({
      entity_type: z.string(), // "opportunity", "account", "contact", "lead"
      mode: z.enum(["read", "write", "read_write"]),
      priority: z.number(), // Display priority (lower = higher priority)
    })
  ),

  // Capabilities available in this domain
  capabilities: z.array(
    z.object({
      id: z.string(), // "qualify-lead", "advance-deal", "forecast"
      name: z.string(),
      triggers: z.array(z.string()), // "user_opens_leads_page", "user_views_deal"
      requires_fields: z.array(z.string()), // Which merge fields must be populated
      consumes_signals: z.array(z.string()), // "lead_score_spike", "email_engagement"
      produces_outcomes: z.array(z.string()), // "deal_prioritized", "brief_prepared"
    })
  ),

  // Merge fields this domain cares about
  merge_fields: z.array(z.string()), // List of canonical fields like "value", "stage", "engagement_score"

  // Operating rhythm (when does the domain activate?)
  operating_rhythm: z.object({
    trigger_event: z.string(), // "on_sync_complete", "on_user_open_app", "on_schedule"
    frequency: z.enum(["realtime", "hourly", "daily", "weekly"]),
  }),
});

export type OperationalDomain = z.infer<typeof OperationalDomainSchema>;

/**
 * SALES (WIN) Operational Domain for Customer Zero
 *
 * This is the "find prospects → qualify → meet → close deal" motion.
 * It's the first motion we're optimizing for, driven by:
 * - Apollo (find + qualify prospects)
 * - Freshsales (CRM, deal pipeline)
 * - Gmail (engagement signals)
 * - Zoom/Cal (meeting scheduling + engagement)
 * - Razorpay/Stripe (payment signals post-close)
 */
export const SALES_WIN_DOMAIN: OperationalDomain = {
  id: "sales-win",
  name: "Sales",
  functional_category: "sales",
  description:
    "Find prospects, qualify fit, schedule meetings, close deals. Primary motion: prospect discovery → ICP scoring → deal advancement → close → cash.",
  icon: "🎯",

  active_connectors: [
    // Primary: CRM is the source of truth for deal stage and ownership
    {
      system: "freshsales",
      role: "primary",
      required: true,
    },
    // Primary: Prospecting + intent signals
    {
      system: "apollo",
      role: "primary",
      required: false, // Can work without, but WITH it dramatically improves lead quality
    },
    // Signal: Email engagement tells us if prospect is interested
    {
      system: "gmail",
      role: "signal",
      required: false,
    },
    // Signal: Meeting scheduling + attendance
    {
      system: "zoom",
      role: "signal",
      required: false,
    },
    {
      system: "cal",
      role: "signal",
      required: false,
    },
    // Signal: Payment behavior post-close (expansion opportunity detection)
    {
      system: "razorpay",
      role: "signal",
      required: false,
    },
    // Signal: For outreach sequences
    {
      system: "mailer-lite",
      role: "signal",
      required: false,
    },
  ],

  business_objects: [
    // Lead: prospect stage, before they enter CRM pipeline
    {
      entity_type: "lead",
      mode: "read_write",
      priority: 1,
    },
    // Opportunity: active deal in pipeline
    {
      entity_type: "opportunity",
      mode: "read_write",
      priority: 2,
    },
    // Account: company being sold to
    {
      entity_type: "account",
      mode: "read_write",
      priority: 3,
    },
    // Contact: individual decision maker
    {
      entity_type: "contact",
      mode: "read_write",
      priority: 4,
    },
  ],

  capabilities: [
    {
      id: "qualify-lead",
      name: "Qualify Lead",
      triggers: ["user_opens_leads_page", "new_lead_created"],
      requires_fields: ["fit_score", "icp_match", "seniority", "company_size", "industry"],
      consumes_signals: ["lead_score", "intent_topic"],
      produces_outcomes: ["lead_ranked", "lead_ready_to_call"],
    },
    {
      id: "prepare-meeting-brief",
      name: "Prepare Meeting Brief",
      triggers: ["user_opens_deal", "meeting_scheduled"],
      requires_fields: [
        "last_activity_date",
        "email_thread_summary",
        "decision_maker",
        "budget_signal",
        "competitor_info",
      ],
      consumes_signals: ["engagement_score", "response_time"],
      produces_outcomes: ["brief_ready", "talking_points_suggested"],
    },
    {
      id: "advance-deal",
      name: "Advance Deal Stage",
      triggers: ["user_closes_meeting", "deal_moved_in_crm"],
      requires_fields: ["stage", "probability", "owner"],
      consumes_signals: ["champion_engaged", "budget_confirmed"],
      produces_outcomes: ["deal_advanced", "next_action_suggested"],
    },
    {
      id: "forecast-revenue",
      name: "Forecast Revenue",
      triggers: ["on_schedule"],
      requires_fields: ["value", "stage", "probability", "close_date"],
      consumes_signals: ["deal_velocity", "stalled_flag"],
      produces_outcomes: ["forecast_updated", "at_risk_deals_flagged"],
    },
    {
      id: "detect-stalled-deal",
      name: "Detect Stalled Deal",
      triggers: ["on_schedule"],
      requires_fields: ["days_in_stage", "last_activity_date"],
      consumes_signals: ["email_silence", "meeting_no_show"],
      produces_outcomes: ["stalled_deal_flagged", "intervention_suggested"],
    },
  ],

  merge_fields: [
    // Identity fields (used for linking across connectors)
    "email",
    "domain",
    "phone",

    // Scoring fields
    "fit_score", // From Apollo: ICP match
    "lead_score", // From Freshsales: implicit interest
    "engagement_score", // From Gmail: email interactions
    "competitor_score", // From research signals

    // Activity fields (recency-based signals)
    "last_activity_date",
    "last_email_opened_date",
    "last_email_clicked_date",
    "last_meeting_date",
    "email_thread_count",
    "email_open_count",
    "email_click_count",

    // Deal fields
    "stage", // CRM stage name
    "value", // Deal amount (normalized across Freshsales, Razorpay, Stripe)
    "probability", // Win probability
    "owner", // Sales rep ID
    "close_date", // Expected close date
    "days_in_stage", // How long in current stage

    // Context fields
    "seniority", // Decision maker level
    "decision_maker", // Boolean flag
    "buying_role", // Title/role
    "company_size",
    "industry",
    "budget_signal", // From intent data
    "pain_topics", // From research/engagement
    "competitor_intel", // Which competitor are they evaluating

    // Engagement fields
    "reply_rate", // Response rate to outreach
    "response_time", // How fast they reply
    "champion_engaged", // Key contact actively engaged
    "meeting_no_show", // Did they skip meeting?

    // Post-close fields (for expansion detection)
    "payment_status", // From Razorpay/Stripe
    "subscription_id",
    "mrr", // Post-close recurring revenue

    // Flags
    "stalled_flag", // No activity for N days
    "at_risk_flag", // Probability of loss
    "expansion_opportunity", // Expansion signals post-close
  ],

  operating_rhythm: {
    trigger_event: "on_sync_complete",
    frequency: "realtime", // Freshsales + Apollo sync in realtime
  },
};

/**
 * CS (GROW) Operational Domain for Customer Zero
 *
 * This is the "keep customers, expand their usage, increase lifetime value" motion.
 * It reuses Account, Opportunity (post-close, expansion deals), Ticket, and Health metrics.
 */
export const CS_GROW_DOMAIN: OperationalDomain = {
  id: "cs-grow",
  name: "Customer Success",
  functional_category: "cs",
  description:
    "Monitor customer health, detect churn, identify expansion opportunities, manage renewals.",
  icon: "🚀",

  active_connectors: [
    {
      system: "freshsales",
      role: "primary",
      required: true,
    },
    {
      system: "razorpay",
      role: "primary",
      required: true,
    },
    {
      system: "zoom",
      role: "signal",
      required: false,
    },
    {
      system: "gmail",
      role: "signal",
      required: false,
    },
  ],

  business_objects: [
    {
      entity_type: "account",
      mode: "read_write",
      priority: 1,
    },
    {
      entity_type: "opportunity",
      mode: "read", // Read-only: expansion opportunities detected from usage
      priority: 2,
    },
  ],

  capabilities: [
    {
      id: "monitor-health",
      name: "Monitor Customer Health",
      triggers: ["on_schedule"],
      requires_fields: ["usage_trend", "support_sentiment", "payment_status"],
      consumes_signals: ["health_score_drop", "engagement_decline"],
      produces_outcomes: ["health_dashboard_updated", "at_risk_flagged"],
    },
    {
      id: "detect-expansion",
      name: "Detect Expansion Opportunity",
      triggers: ["on_schedule"],
      requires_fields: ["feature_adoption", "usage_growth", "budget_signal"],
      consumes_signals: ["usage_velocity", "feature_interest"],
      produces_outcomes: ["expansion_opportunity_found", "expansion_deal_created"],
    },
  ],

  merge_fields: [
    "domain",
    "email",
    "health_score",
    "usage_trend",
    "feature_adoption",
    "support_sentiment",
    "payment_status",
    "subscription_id",
    "mrr",
    "last_interaction_date",
    "renewal_date",
    "expansion_opportunity",
  ],

  operating_rhythm: {
    trigger_event: "on_sync_complete",
    frequency: "daily",
  },
};

/**
 * FINANCE (COLLECT) Operational Domain
 */
export const FINANCE_COLLECT_DOMAIN: OperationalDomain = {
  id: "finance-collect",
  name: "Finance",
  functional_category: "finance",
  description: "Track invoices, collections, cash flow, revenue.",
  icon: "💰",

  active_connectors: [
    {
      system: "razorpay",
      role: "primary",
      required: true,
    },
    {
      system: "freshsales",
      role: "signal",
      required: false,
    },
  ],

  business_objects: [
    {
      entity_type: "account",
      mode: "read",
      priority: 1,
    },
    {
      entity_type: "opportunity",
      mode: "read",
      priority: 2,
    },
  ],

  capabilities: [
    {
      id: "prioritize-collections",
      name: "Prioritize Collections",
      triggers: ["on_schedule"],
      requires_fields: ["payment_status", "days_overdue", "account_health", "payment_history"],
      consumes_signals: ["collection_risk", "payment_delay_signal"],
      produces_outcomes: ["collection_priority_list", "collection_strategy"],
    },
    {
      id: "forecast-cash-flow",
      name: "Forecast Cash Flow",
      triggers: ["on_schedule"],
      requires_fields: ["payment_status", "subscription_value", "churn_risk"],
      consumes_signals: ["payment_delay_pattern", "churn_probability"],
      produces_outcomes: ["cash_flow_forecast", "shortage_alert"],
    },
  ],

  merge_fields: [
    "domain",
    "email",
    "payment_status",
    "invoice_id",
    "days_overdue",
    "payment_history",
    "subscription_value",
    "mrr",
    "account_health",
    "churn_risk",
  ],

  operating_rhythm: {
    trigger_event: "on_sync_complete",
    frequency: "daily",
  },
};

export const OPERATIONAL_DOMAINS = {
  "sales-win": SALES_WIN_DOMAIN,
  "cs-grow": CS_GROW_DOMAIN,
  "finance-collect": FINANCE_COLLECT_DOMAIN,
};
