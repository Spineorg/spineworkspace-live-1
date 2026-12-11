/**
 * Revenue Domain Schema — Sales, Marketing, and Content intelligence.
 *
 * 11 tables, 181 properly-typed fields covering the full revenue lifecycle:
 *
 * **Sales (5 tables):** SalesPipeline → SalesActivity → LeadManagement → SalesForecast → SalesCompensation
 * **Marketing (4 tables):** CampaignPerformance → ContentPerformance → MarketingAnalytics → ABMTargetAccount
 * **Content (2 tables):** ContentCalendar → ContentAsset
 *
 * Every field is required unless explicitly marked `| null`.
 * Dates are ISO-8601 strings. Monetary values are in USD.
 */

// ═══════════════════════════════════════════════════════════════════════════════
// DOMAIN 1: SALES
// ═══════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 1: SalesPipeline (33 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single sales opportunity tracking deal progression from discovery through
 * close. One row per opportunity.
 */
export interface SalesPipeline {
  /** Unique opportunity identifier (UUID or CRM ID). */
  opportunity_id: string;
  /** Foreign key to the account in the CRM. */
  account_id: string;
  /** Human-readable opportunity name, e.g. "Acme Corp — Enterprise Expansion". */
  opportunity_name: string;
  /** Classification of the deal type. */
  opportunity_type: "new_business" | "expansion" | "renewal" | "upsell";
  /** Current stage in the sales pipeline. */
  stage: "discovery" | "qualification" | "proposal" | "negotiation" | "closed_won" | "closed_lost";
  /** ISO-8601 date when the opportunity entered the current stage. */
  stage_entered_date: string;
  /** Total deal value in USD. */
  amount_usd: number;
  /** ISO-4217 currency code, e.g. "USD", "EUR". Defaults to "USD". */
  currency: string;
  /** Win probability as a percentage (0–100). */
  probability_percent: number;
  /** amount_usd × probability_percent / 100. */
  weighted_amount_usd: number;
  /** Revenue forecast bucket. */
  forecast_category: "pipeline" | "best_case" | "commit" | "closed";
  /** ISO-8601 date the deal is expected to close. */
  expected_close_date: string;
  /** ISO-8601 date the deal actually closed, or null if still open. */
  actual_close_date: string | null;
  /** Number of days from opportunity creation to close (0 if still open). */
  sales_cycle_days: number;
  /** Original lead source that generated this opportunity. */
  lead_source: string;
  /** Numeric lead score at time of opportunity creation (0–100). */
  lead_score: number;
  /** ID of the marketing campaign that sourced or influenced this deal. */
  campaign_id: string;
  /** User ID of the opportunity owner (AE). */
  owner_id: string;
  /** Full name of the opportunity owner. */
  owner_name: string;
  /** Team or pod the owner belongs to. */
  team_id: string;
  /** Contact ID of the internal champion at the prospect. */
  champion_id: string;
  /** Contact ID of the decision maker at the prospect. */
  decision_maker_id: string;
  /** Contact ID of the economic buyer (budget holder). */
  economic_buyer_id: string;
  /** Primary competitor vying for this deal. */
  competitor_primary: string;
  /** How we differentiate against the primary competitor. */
  competitive_positioning: string;
  /** The agreed next step to advance the deal. */
  next_step: string;
  /** ISO-8601 date of the most recent sales activity on this opportunity. */
  last_activity_date: string;
  /** Number of calendar days the opportunity has been in the current stage. */
  days_in_stage: number;
  /** Reason for losing the deal (populated only when stage = closed_lost). */
  loss_reason: string;
  /** Reason for winning the deal (populated only when stage = closed_won). */
  win_reason: string;
  /** Free-form notes about the deal. */
  deal_notes: string;
  /** ID of the linked strategic objective this deal supports. */
  linked_strategic_objective: string;
  /** ID of the linked initiative this deal is part of. */
  linked_initiative: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 2: SalesActivity (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single sales activity (call, email, meeting, demo, etc.) logged against
 * an account or opportunity. Multiple activities per opportunity.
 */
export interface SalesActivity {
  /** Unique activity identifier. */
  activity_id: string;
  /** Foreign key to the account. */
  account_id: string;
  /** Foreign key to the opportunity (may be empty for top-of-funnel activities). */
  opportunity_id: string;
  /** Type of sales activity. */
  activity_type: "call" | "email" | "meeting" | "demo" | "proposal_sent" | "follow_up";
  /** ISO-8601 datetime when the activity occurred. */
  activity_date: string;
  /** Duration of the activity in minutes. */
  duration_minutes: number;
  /** Whether the activity was initiated by us or the prospect. */
  direction: "inbound" | "outbound";
  /** Brief subject line for the activity. */
  subject: string;
  /** Detailed description or summary of the activity. */
  description: string;
  /** Outcome of the activity, e.g. "Interested — wants demo", "No answer". */
  outcome: string;
  /** Names or IDs of internal participants. */
  attendees_internal: string[];
  /** Names or IDs of external (prospect/customer) participants. */
  attendees_external: string[];
  /** Overall sentiment observed during the activity. */
  sentiment: "positive" | "neutral" | "negative";
  /** The agreed-upon next action following this activity. */
  next_action: string;
  /** ISO-8601 date by which the next action should occur. */
  next_action_date: string;
  /** User ID of the person who logged this activity. */
  logged_by: string;
  /** System that captured this activity. */
  source: "crm" | "email" | "calendar" | "manual";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 3: LeadManagement (22 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single lead record from first touch through qualification and conversion.
 * One row per lead.
 */
export interface LeadManagement {
  /** Unique lead identifier. */
  lead_id: string;
  /** Full name of the lead. */
  lead_name: string;
  /** Company the lead works at. */
  company: string;
  /** Email address of the lead. */
  email: string;
  /** Phone number of the lead. */
  phone: string;
  /** Channel that generated the lead. */
  lead_source:
    | "inbound"
    | "outbound"
    | "referral"
    | "event"
    | "partner"
    | "website"
    | "social"
    | "paid";
  /** Current status in the lead lifecycle. */
  lead_status: "new" | "contacted" | "qualified" | "unqualified" | "converted" | "recycled";
  /** Marketing / sales qualification stage. */
  qualification_status: "unqualified" | "mql" | "sql" | "sal";
  /** Composite lead score (0–100). */
  lead_score: number;
  /** Score based on firmographic and demographic fit (0–100). */
  demographic_score: number;
  /** Score based on behavioral engagement signals (0–100). */
  engagement_score: number;
  /** User ID of the person this lead is assigned to. */
  assigned_to: string;
  /** ISO-8601 date when the lead was assigned. */
  assigned_date: string;
  /** Account ID created when this lead was converted, or null if not yet converted. */
  converted_account_id: string | null;
  /** Opportunity ID created when this lead was converted, or null if not yet converted. */
  converted_opportunity_id: string | null;
  /** ISO-8601 date when the lead was converted, or null if not yet converted. */
  converted_date: string | null;
  /** ID of the campaign that generated this lead. */
  campaign_id: string;
  /** Channel of the first marketing touch. */
  first_touch_channel: string;
  /** Channel of the most recent marketing touch. */
  last_touch_channel: string;
  /** Name or ID of the nurture sequence the lead is enrolled in. */
  nurture_sequence: string;
  /** Number of days the lead has been in the nurture sequence. */
  days_in_nurture: number;
  /** Reason the lead was disqualified, or empty string if not disqualified. */
  disqualification_reason: string;
  /** Free-form notes about the lead. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 4: SalesForecast (13 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A sales forecast snapshot for a given period and category.
 * Multiple forecasts per period (one per category).
 */
export interface SalesForecast {
  /** Unique forecast identifier. */
  forecast_id: string;
  /** The period this forecast covers, e.g. "Q3 2026". */
  period: string;
  /** ISO-8601 date when this forecast was generated. */
  forecast_date: string;
  /** Revenue bucket this forecast represents. */
  category: "pipeline" | "best_case" | "commit" | "closed";
  /** Total forecasted amount in USD. */
  amount_usd: number;
  /** Number of opportunities included in this forecast. */
  count: number;
  /** Average deal size across included opportunities. */
  average_deal_size: number;
  /** User ID of the person who created this forecast. */
  created_by: string;
  /** ISO-8601 datetime when this forecast record was created. */
  created_at: string;
  /** Reason for any manual adjustment to the forecast. */
  adjustment_reason: string;
  /** Qualitative confidence in the forecast accuracy. */
  confidence_level: "high" | "medium" | "low";
  /** ID of the quarterly target this forecast maps to. */
  linked_quarter_target: string;
  /** Percentage of the target achieved so far (0–100+). */
  attainment_percent: number;
  /** Free-form notes about the forecast. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 5: SalesCompensation (13 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single compensation record for a sales representative for a given period.
 * One row per rep per period.
 */
export interface SalesCompensation {
  /** Unique compensation record identifier. */
  comp_id: string;
  /** User ID of the sales representative. */
  rep_id: string;
  /** Full name of the sales representative. */
  rep_name: string;
  /** The compensation period, e.g. "Q3 2026", "September 2026". */
  period: string;
  /** Quota assigned for this period in USD. */
  quota_usd: number;
  /** Actual attainment in USD for this period. */
  attainment_usd: number;
  /** Attainment as a percentage of quota (0–100+). */
  attainment_percent: number;
  /** Commission rate as a decimal, e.g. 0.10 for 10%. */
  commission_rate: number;
  /** Commission earned in USD for this period. */
  commission_earned_usd: number;
  /** Whether an accelerator multiplier was applied. */
  accelerator_applied: boolean;
  /** Bonus compensation earned in USD for this period. */
  bonus_earned_usd: number;
  /** Total compensation (base + commission + bonus) in USD. */
  total_compensation_usd: number;
  /** Current status of the payout. */
  payout_status: "pending" | "calculated" | "paid";
}

// ═══════════════════════════════════════════════════════════════════════════════
// DOMAIN 2: MARKETING
// ═══════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 6: CampaignPerformance (25 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Performance metrics for a single marketing campaign.
 * One row per campaign.
 */
export interface CampaignPerformance {
  /** Unique campaign identifier. */
  campaign_id: string;
  /** Human-readable campaign name. */
  campaign_name: string;
  /** Type of marketing campaign. */
  campaign_type:
    | "email"
    | "paid_search"
    | "social"
    | "event"
    | "webinar"
    | "content"
    | "abm"
    | "partner";
  /** Current status of the campaign. */
  status: "planned" | "active" | "pushed" | "completed" | "cancelled";
  /** ISO-8601 date when the campaign started or is planned to start. */
  start_date: string;
  /** ISO-8601 date when the campaign ended or is planned to end. */
  end_date: string;
  /** Allocated budget for this campaign in USD. */
  budget_usd: number;
  /** Actual spend to date in USD. */
  spend_usd: number;
  /** Total number of ad impressions served. */
  impressions: number;
  /** Total number of clicks received. */
  clicks: number;
  /** Click-through rate as a percentage (clicks / impressions × 100). */
  click_through_rate: number;
  /** Total number of leads generated by this campaign. */
  leads_generated: number;
  /** Number of leads that reached MQL status. */
  mql_generated: number;
  /** Number of leads that reached SQL status. */
  sql_generated: number;
  /** Number of opportunities created from this campaign. */
  opportunities_generated: number;
  /** Total pipeline value in USD generated by this campaign. */
  pipeline_generated_usd: number;
  /** Total revenue attributed to this campaign in USD. */
  revenue_attributed_usd: number;
  /** Cost per lead in USD (spend_usd / leads_generated). */
  cpl_usd: number;
  /** Customer acquisition cost in USD (spend_usd / customers acquired). */
  cac_usd: number;
  /** Return on ad spend (revenue_attributed_usd / spend_usd). */
  roas: number;
  /** Return on investment as a percentage ((revenue − spend) / spend × 100). */
  roi_percent: number;
  /** Cost per MQL in USD (spend_usd / mql_generated). */
  cost_per_mql: string;
  /** Description of the target audience for this campaign. */
  target_audience: string;
  /** Primary channel used for this campaign. */
  channel: string;
  /** User ID of the campaign owner. */
  owner_id: string;
  /** Free-form notes about the campaign. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 7: ContentPerformance (21 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Performance metrics for a single content asset (blog post, whitepaper, etc.).
 * One row per content piece.
 */
export interface ContentPerformance {
  /** Unique content identifier. */
  content_id: string;
  /** Title of the content piece. */
  content_title: string;
  /** Type of content. */
  content_type:
    | "blog"
    | "case_study"
    | "whitepaper"
    | "video"
    | "webinar"
    | "podcast"
    | "infographic";
  /** ISO-8601 date when the content was published. */
  publish_date: string;
  /** Primary distribution channel, e.g. "website", "YouTube", "LinkedIn". */
  channel: string;
  /** Public URL where the content can be accessed. */
  url: string;
  /** Total page views or plays. */
  views: number;
  /** Number of unique visitors. */
  unique_visitors: number;
  /** Average time spent on the page in seconds. */
  time_on_page_seconds: number;
  /** Bounce rate as a percentage (0–100). */
  bounce_rate: number;
  /** Number of leads generated from this content. */
  leads_generated: number;
  /** Number of MQLs generated from this content. */
  mql_generated: number;
  /** Pipeline value in USD influenced by this content. */
  pipeline_influenced_usd: number;
  /** Total social media shares. */
  social_shares: number;
  /** Number of inbound backlinks to this content. */
  backlinks: number;
  /** Search engine ranking position for the primary keyword. */
  seo_rank: number;
  /** Conversion rate as a percentage (0–100). */
  conversion_rate: number;
  /** Composite engagement score (0–100). */
  engagement_score: number;
  /** User ID of the content author. */
  author_id: string;
  /** Current status of the content. */
  status: "draft" | "review" | "published" | "archived";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 8: MarketingAnalytics (15 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single marketing metric tracked over time.
 * Multiple metrics across awareness, consideration, conversion, and retention.
 */
export interface MarketingAnalytics {
  /** Unique metric identifier. */
  metric_id: string;
  /** Human-readable metric name, e.g. "Website Traffic", "MQL-to-SQL Conversion Rate". */
  metric_name: string;
  /** Funnel stage this metric belongs to. */
  metric_category: "awareness" | "consideration" | "conversion" | "retention";
  /** The period this measurement covers, e.g. "August 2026", "Q3 2026". */
  period: string;
  /** Current measured value. */
  current_value: number;
  /** Value from the previous period. */
  previous_value: number;
  /** Percentage change from previous to current ((current − previous) / previous × 100). */
  change_percent: number;
  /** Target value for this metric. */
  target_value: number;
  /** Percentage of target achieved (current_value / target_value × 100). */
  attainment_percent: number;
  /** Marketing channel this metric is associated with. */
  channel: string;
  /** ID of the campaign this metric is associated with. */
  campaign_id: string;
  /** System or tool that produced this metric, e.g. "Google Analytics", "HubSpot". */
  data_source: string;
  /** ISO-8601 date when the measurement was taken. */
  measurement_date: string;
  /** Direction of the metric trend. */
  trend: "improving" | "stable" | "declining";
  /** Plain-language statement of the business impact of this metric. */
  business_impact_statement: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 9: ABMTargetAccount (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An account-based marketing (ABM) target account record.
 * Tracks marketing engagement and readiness for sales handoff.
 */
export interface ABMTargetAccount {
  /** Unique ABM record identifier. */
  abm_id: string;
  /** Foreign key to the account. */
  account_id: string;
  /** ABM tier indicating priority and investment level. */
  tier: "tier1" | "tier2" | "tier3";
  /** Why this account was selected for ABM targeting. */
  target_reason: string;
  /** ICP fit score (0–100) measuring how well the account matches the ideal customer profile. */
  ideal_customer_profile_score: number;
  /** User ID of the assigned marketing owner. */
  assigned_marketing_owner: string;
  /** User ID of the assigned sales owner. */
  assigned_sales_owner: string;
  /** Composite engagement score based on marketing interactions (0–100). */
  engagement_score: number;
  /** Intent signal score from third-party intent data (0–100). */
  intent_score: number;
  /** IDs or names of campaigns currently targeting this account. */
  campaigns_targeting: string[];
  /** IDs or names of personalized content created for this account. */
  content_personalized: string[];
  /** ISO-8601 date of the most recent engagement with this account. */
  last_engagement_date: string;
  /** ISO-8601 date of the next planned marketing touch. */
  next_planned_touch: string;
  /** Current ABM status for this account. */
  status: "identified" | "engaged" | "nurturing" | "sales_ready" | "converted";
}

// ═══════════════════════════════════════════════════════════════════════════════
// DOMAIN 3: CONTENT
// ═══════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 10: ContentCalendar (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A planned or published content item on the content calendar.
 * One row per content piece.
 */
export interface ContentCalendar {
  /** Unique content identifier. */
  content_id: string;
  /** Title of the content piece. */
  title: string;
  /** Type of content. */
  content_type:
    | "blog"
    | "social"
    | "email"
    | "video"
    | "webinar"
    | "case_study"
    | "whitepaper"
    | "podcast";
  /** Current production status. */
  status: "idea" | "drafting" | "review" | "scheduled" | "published" | "archived";
  /** ISO-8601 date when the content is scheduled to publish or was published. */
  publish_date: string;
  /** Primary channel for distribution, e.g. "blog", "YouTube", "LinkedIn". */
  publish_channel: string;
  /** Public URL where the content is accessible, or empty string if not yet published. */
  url: string;
  /** The persona this content is designed to reach, e.g. "CTO", "Integration Lead". */
  target_persona: string;
  /** Funnel stage this content targets. */
  target_funnel_stage: "awareness" | "consideration" | "decision";
  /** User ID of the content author. */
  author_id: string;
  /** User ID of the reviewer responsible for approvals. */
  reviewer_id: string;
  /** Target SEO keywords for this content. */
  seo_keywords: string[];
  /** Meta description for search engine results (max ~160 characters). */
  meta_description: string;
  /** Channels where this content will be distributed. */
  distribution_channels: string[];
  /** Post-publish performance notes and observations. */
  performance_notes: string;
  /** ID of the linked marketing campaign. */
  linked_campaign: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 11: ContentAsset (15 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A reusable content asset (image, video, template, etc.) stored in the
 * content library. One row per asset.
 */
export interface ContentAsset {
  /** Unique asset identifier. */
  asset_id: string;
  /** Human-readable asset name. */
  asset_name: string;
  /** Type of content asset. */
  asset_type: "image" | "video" | "document" | "template" | "snippet";
  /** URL where the asset file is stored. */
  file_url: string;
  /** File size in bytes. */
  file_size_bytes: number;
  /** File format, e.g. "png", "mp4", "docx", "html". */
  format: string;
  /** Usage rights or licensing terms, e.g. "royalty-free", "editorial only". */
  usage_rights: string;
  /** ISO-8601 date when the usage license expires, or "perpetual". */
  license_expiry: string;
  /** Tags for searchability and categorization. */
  tags: string[];
  /** Names or IDs of products this asset is associated with. */
  associated_products: string[];
  /** Total number of times this asset has been downloaded. */
  download_count: number;
  /** Total number of times this asset has been used in content or campaigns. */
  usage_count: number;
  /** User ID of the person who created this asset. */
  created_by: string;
  /** ISO-8601 datetime when this asset was created. */
  created_date: string;
  /** ISO-8601 datetime of the most recent update. */
  last_updated: string;
  /** Current lifecycle status of the asset. */
  status: "active" | "deprecated" | "archived";
}
