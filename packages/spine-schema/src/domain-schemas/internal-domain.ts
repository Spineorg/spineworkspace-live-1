/**
 * Internal Domain Schemas — four operational domains that power internal
 * company operations: Personal work management, Human Resources, Legal,
 * and Founder/Executive Operations.
 *
 * 17 tables, ~230 properly-typed fields covering the full internal lifecycle:
 *   Personal    → PersonalTask → PersonalGoal → PersonalNote → PersonalCalendar
 *   HR          → EmployeeProfile → HiringPipeline → PerformanceReview →
 *                 LearningDevelopment → EmployeeEngagement
 *   Legal       → ContractRegistry → ComplianceTracker → LegalMatter →
 *                 IntellectualProperty
 *   Founder Ops → CompanyOKR → BoardGovernance → StrategicInitiative →
 *                 InvestorRelations
 *
 * Every field is required unless explicitly marked `| null`.
 * Dates are ISO-8601 strings. Monetary values are in USD.
 */

// ═════════════════════════════════════════════════════════════════════════════
// Domain 1: Personal (Individual Work Management)
// ═════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 1: PersonalTask (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A personal task or action item tracked by an individual.
 * Covers work tasks, personal errands, learning goals, and admin duties.
 */
export interface PersonalTask {
  /** Unique task identifier. */
  task_id: string;
  /** Short name / title of the task. */
  task_name: string;
  /** Detailed description of what needs to be done. */
  description: string;
  /** Functional category of the task. */
  category: "work" | "personal" | "learning" | "admin";
  /** Current status. */
  status: "todo" | "in_progress" | "blocked" | "done" | "cancelled";
  /** Priority level. */
  priority: "urgent" | "high" | "medium" | "low";
  /** ISO-8601 date by which the task should be completed. */
  due_date: string;
  /** ISO-8601 date when the task was actually completed. Null if not yet done. */
  completed_date: string | null;
  /** Estimated time to complete in minutes. */
  estimated_minutes: number;
  /** Actual time spent in minutes. Zero if not yet started. */
  actual_minutes: number;
  /** ID of the linked project (if any). */
  linked_project: string | null;
  /** ID of the linked account (if any). */
  linked_account: string | null;
  /** ID of the linked strategic initiative (if any). */
  linked_initiative: string | null;
  /** Origin context for the task, e.g. "meeting follow-up", "email action". */
  context: string;
  /** Recurrence pattern for repeating tasks. */
  recurrence: "none" | "daily" | "weekly" | "monthly";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 2: PersonalGoal (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A personal goal tracked by an individual — OKRs, KPIs, learning targets,
 * or health objectives.
 */
export interface PersonalGoal {
  /** Unique goal identifier. */
  goal_id: string;
  /** Short name of the goal. */
  goal_name: string;
  /** Type of goal framework or domain. */
  goal_type: "okr" | "kpi" | "personal" | "learning" | "health";
  /** Detailed description of the goal. */
  description: string;
  /** Name of the metric being tracked, e.g. "Revenue Closed", "Courses Completed". */
  metric_name: string;
  /** The target value to achieve. */
  target_value: number;
  /** The current measured value. */
  current_value: number;
  /** Unit of measurement, e.g. "dollars", "count", "hours", "percentage". */
  unit: string;
  /** Time period over which the goal is measured. */
  period: "weekly" | "monthly" | "quarterly" | "annual";
  /** Current status of the goal. */
  status: "active" | "achieved" | "missed" | "paused";
  /** Calculated progress as a percentage (0–100). */
  progress_percent: number;
  /** Free-form notes on progress, blockers, or reflections. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 3: PersonalNote (10 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A personal note — meeting notes, ideas, learning summaries, decisions,
 * or reference material.
 */
export interface PersonalNote {
  /** Unique note identifier. */
  note_id: string;
  /** Title of the note. */
  title: string;
  /** Full content body (Markdown or plain text). */
  content: string;
  /** Functional category of the note. */
  category: "meeting" | "idea" | "learning" | "decision" | "reference";
  /** Searchable tags for organization and retrieval. */
  tags: string[];
  /** ID of the linked account (if any). */
  linked_account: string | null;
  /** ID of the linked meeting (if any). */
  linked_meeting: string | null;
  /** ISO-8601 datetime when the note was created. */
  created_at: string;
  /** ISO-8601 datetime of the most recent update. */
  updated_at: string;
  /** ID of the note author. */
  author_id: string;
  /** Whether this note is pinned for quick access. */
  is_pinned: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 4: PersonalCalendar (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A personal calendar event — meetings, focus blocks, travel, or personal time.
 */
export interface PersonalCalendar {
  /** Unique event identifier. */
  event_id: string;
  /** Title of the event. */
  title: string;
  /** Type of calendar event. */
  event_type: "meeting" | "focus_time" | "travel" | "personal";
  /** ISO-8601 datetime when the event starts. */
  start_time: string;
  /** ISO-8601 datetime when the event ends. */
  end_time: string;
  /** Duration of the event in minutes. */
  duration_minutes: number;
  /** IANA timezone, e.g. "America/New_York". */
  timezone: string;
  /** Physical or virtual location, e.g. "Zoom", "Conference Room A". */
  location: string;
  /** List of attendee names or emails. */
  attendees: string[];
  /** ID of the linked account (if any). */
  linked_account: string | null;
  /** ID of the linked opportunity (if any). */
  linked_opportunity: string | null;
  /** ID of the linked meeting record (if any). */
  linked_meeting: string | null;
  /** Notes for preparation before the event. */
  preparation_notes: string;
  /** Notes captured after the event for follow-up. */
  follow_up_notes: string;
}

// ═════════════════════════════════════════════════════════════════════════════
// Domain 2: Human Resources
// ═════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 5: EmployeeProfile (20 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical employee record. One row per person, combining HR, org,
 * compensation, and performance data.
 */
export interface EmployeeProfile {
  /** Unique employee identifier. */
  employee_id: string;
  /** Employee's first name. */
  first_name: string;
  /** Employee's last name. */
  last_name: string;
  /** Work email address. */
  email: string;
  /** Work phone number. */
  phone: string;
  /** Job title. */
  title: string;
  /** Organizational department. */
  department: string;
  /** Team within the department. */
  team: string;
  /** Functional role, e.g. "Engineer", "Designer", "Sales". */
  role: string;
  /** Seniority level. */
  level: "ic" | "manager" | "director" | "vp" | "c_level";
  /** Employee ID of the direct manager. */
  manager_id: string;
  /** Employee ID of the skip-level manager. */
  skip_level_manager_id: string;
  /** Employment arrangement type. */
  employment_type: "full_time" | "part_time" | "contractor" | "intern";
  /** Current employment status. */
  employment_status: "active" | "on_leave" | "terminated" | "contractor";
  /** ISO-8601 date when the employee started. */
  start_date: string;
  /** ISO-8601 date when the employee left. Null if still active. */
  end_date: string | null;
  /** Number of full months of tenure. */
  tenure_months: number;
  /** Primary work location, e.g. "San Francisco, CA". */
  location: string;
  /** IANA timezone, e.g. "America/Los_Angeles". */
  timezone: string;
  /** Work arrangement model. */
  work_model: "remote" | "hybrid" | "onsite";
  /** Compensation band, e.g. "L5", "IC3", "M2". */
  salary_band: string;
  /** ISO 4217 currency code for compensation, e.g. "USD". */
  compensation_currency: string;
  /** List of the employee's key skills. */
  skills: string[];
  /** List of professional certifications held. */
  certifications: string[];
  /** Most recent performance rating, e.g. "Exceeds", "Meets", "Below". */
  performance_rating: string;
  /** ISO-8601 date of the last performance review. */
  last_review_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 6: HiringPipeline (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A job requisition in the hiring pipeline. Tracks the full lifecycle from
 * draft through sourcing, interviewing, offer, and fill.
 */
export interface HiringPipeline {
  /** Unique requisition identifier. */
  requisition_id: string;
  /** Job title for the open role. */
  job_title: string;
  /** Department the role belongs to. */
  department: string;
  /** Team within the department. */
  team: string;
  /** Current status of the requisition. */
  status: "draft" | "open" | "interviewing" | "offer_extended" | "filled" | "cancelled" | "on_hold";
  /** Priority of the hire. */
  priority: "critical" | "high" | "medium" | "low";
  /** Employee ID of the hiring manager. */
  hiring_manager_id: string;
  /** Employee ID of the assigned recruiter. */
  recruiter_id: string;
  /** ISO-8601 date when the requisition was opened. */
  opened_date: string;
  /** ISO-8601 date by which the role should be filled. */
  target_fill_date: string;
  /** ISO-8601 date when the role was actually filled. Null if still open. */
  actual_fill_date: string | null;
  /** Total candidates sourced for this requisition. */
  candidates_sourced: number;
  /** Number of candidates who passed initial screening. */
  candidates_screened: number;
  /** Number of candidates who completed interviews. */
  candidates_interviewed: number;
  /** Number of offers extended. */
  offers_extended: number;
  /** Number of offers accepted. */
  offers_accepted: number;
  /** Calendar days from opened_date to actual_fill_date (or today). */
  time_to_fill_days: number;
  /** Total cost of hiring for this requisition in USD. */
  cost_per_hire_usd: number;
  /** URL to the full job description document. */
  job_description_url: string;
  /** Minimum of the posted salary range in USD. */
  salary_range_min: number;
  /** Maximum of the posted salary range in USD. */
  salary_range_max: number;
  /** Source channel for the hired candidate. */
  source: "referral" | "job_board" | "agency" | "linkedin" | "internal";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 7: PerformanceReview (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A performance review cycle for an individual employee. Tracks self-review,
 * manager review, calibration, and final outcomes.
 */
export interface PerformanceReview {
  /** Unique review identifier. */
  review_id: string;
  /** Employee ID of the person being reviewed. */
  employee_id: string;
  /** The review period, e.g. "Q3 2026", "Annual 2026". */
  review_period: string;
  /** Type of review. */
  review_type: "quarterly" | "annual" | "30_60_90" | "probation";
  /** Current status in the review workflow. */
  status: "not_started" | "self_review" | "manager_review" | "calibration" | "completed";
  /** Whether the self-review has been submitted. */
  self_review_submitted: boolean;
  /** Whether the manager review has been submitted. */
  manager_review_submitted: boolean;
  /** Final overall performance rating, e.g. "Exceeds", "Meets", "Below". */
  overall_rating: string;
  /** Summary of key strengths identified during the review. */
  strengths: string;
  /** Summary of areas where improvement is needed. */
  areas_for_improvement: string;
  /** Status of goals set during the previous review period. */
  goals_status: "on_track" | "at_risk" | "behind";
  /** Recommendation for promotion, e.g. "Yes", "No", "Discuss". */
  promotion_recommendation: string;
  /** Recommendation for compensation adjustment, e.g. "Increase 10%", "No change". */
  compensation_recommendation: string;
  /** Employee ID of the reviewer (typically the manager). */
  reviewer_id: string;
  /** ISO-8601 date when the review is scheduled. */
  review_date: string;
  /** ISO-8601 date when the review cycle was completed. Null if not yet done. */
  completed_date: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 8: LearningDevelopment (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A learning enrollment — courses, certifications, and training programs
 * tracked per employee.
 */
export interface LearningDevelopment {
  /** Unique enrollment identifier. */
  enrollment_id: string;
  /** Employee ID of the learner. */
  employee_id: string;
  /** Name of the course or program. */
  course_name: string;
  /** Type of learning content. */
  course_type: "technical" | "leadership" | "compliance" | "onboarding";
  /** Current enrollment status. */
  status: "enrolled" | "in_progress" | "completed" | "failed" | "dropped";
  /** Name of the learning provider, e.g. "Coursera", "Udemy", "Internal". */
  provider: string;
  /** Cost of the course in USD. */
  cost_usd: number;
  /** ISO-8601 date when the course was completed. Null if not yet done. */
  completion_date: string | null;
  /** Score or grade achieved, e.g. "92%", "Pass". Empty string if N/A. */
  score: string;
  /** Whether a professional certification was earned. */
  certification_earned: boolean;
  /** ID of the linked skill gap this enrollment addresses. */
  linked_skill_gap: string;
  /** ID of the linked personal or performance goal. */
  linked_goal: string;
  /** Whether the employee's manager approved this enrollment. */
  manager_approved: boolean;
  /** Free-form notes on progress or outcomes. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 9: EmployeeEngagement (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An employee engagement survey result. Aggregates participation, scores,
 * and key themes from pulse, annual, onboarding, or exit surveys.
 */
export interface EmployeeEngagement {
  /** Unique survey result identifier. */
  survey_id: string;
  /** Name of the survey, e.g. "Q3 2026 Pulse Survey". */
  survey_name: string;
  /** Type of engagement survey. */
  survey_type: "pulse" | "annual" | "onboarding" | "exit";
  /** Number of employees who responded. */
  response_count: number;
  /** Participation rate as a percentage (0–100). */
  participation_rate_percent: number;
  /** Overall engagement score (0–100). */
  engagement_score: number;
  /** Job satisfaction score (0–100). */
  satisfaction_score: number;
  /** Employee wellbeing score (0–100). */
  wellbeing_score: number;
  /** Employee Net Promoter Score (−100 to +100). */
  enps_score: number;
  /** Predicted retention risk score (0–100, higher = more risk). */
  retention_risk_score: number;
  /** Top strengths identified in the survey results. */
  top_strengths: string[];
  /** Top areas employees flagged for improvement. */
  top_improvement_areas: string[];
  /** ISO-8601 date when the survey was conducted. */
  survey_date: string;
  /** The period this survey covers, e.g. "Q3 2026", "H1 2026". */
  period: string;
}

// ═════════════════════════════════════════════════════════════════════════════
// Domain 3: Legal
// ═════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 10: ContractRegistry (18 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical contract record. Tracks the full lifecycle of legal agreements
 * including MSAs, NDAs, SOWs, order forms, amendments, and renewals.
 */
export interface ContractRegistry {
  /** Unique contract identifier. */
  contract_id: string;
  /** Display name of the contract. */
  contract_name: string;
  /** Type of legal agreement. */
  contract_type: "msa" | "nda" | "sow" | "order_form" | "amendment" | "renewal" | "partner";
  /** Foreign key to the associated account. */
  account_id: string;
  /** Name of the counterparty (other signing entity). */
  counterparty_name: string;
  /** Current lifecycle status of the contract. */
  status: "draft" | "pending_review" | "pending_signature" | "active" | "expired" | "terminated";
  /** ISO-8601 date when the contract becomes effective. */
  effective_date: string;
  /** ISO-8601 date when the contract expires. */
  end_date: string;
  /** ISO-8601 date of the next renewal. Null if not renewable. */
  renewal_date: string | null;
  /** Whether the contract auto-renews upon expiration. */
  auto_renew: boolean;
  /** Total contract value over its full term in USD. */
  total_value_usd: number;
  /** Annualized contract value in USD. */
  annual_value_usd: number;
  /** Payment terms in calendar days, e.g. 30, 45, 60. */
  payment_terms_days: number;
  /** Required notice period in calendar days before termination or non-renewal. */
  notice_period_days: number;
  /** Whether either party can terminate for convenience. */
  termination_for_convenience: boolean;
  /** Employee ID of the legal team owner. */
  legal_owner_id: string;
  /** Employee ID of the business-side owner. */
  business_owner_id: string;
  /** Assessed risk level of the contract. */
  risk_level: "low" | "medium" | "high" | "critical";
  /** Current compliance posture. */
  compliance_status: "compliant" | "non_compliant" | "under_review";
  /** URL to the executed contract document. */
  document_url: string;
  /** ID of the linked sales opportunity (if any). */
  linked_opportunity: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 11: ComplianceTracker (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A compliance requirement tracked against a regulatory or security framework
 * (SOC 2, ISO 27001, GDPR, HIPAA, PCI, CCPA).
 */
export interface ComplianceTracker {
  /** Unique requirement identifier. */
  requirement_id: string;
  /** The compliance framework this requirement belongs to. */
  framework: "soc2" | "iso27001" | "gdpr" | "hipaa" | "pci" | "ccpa";
  /** Short name of the requirement. */
  requirement_name: string;
  /** Detailed description of what the requirement entails. */
  description: string;
  /** Functional category, e.g. "Access Control", "Data Protection". */
  category: string;
  /** Current compliance status for this requirement. */
  status: "compliant" | "non_compliant" | "in_progress" | "not_applicable" | "exception";
  /** URL to the evidence artifact (audit log, screenshot, policy doc). */
  evidence_url: string;
  /** ISO-8601 date when the evidence was collected. */
  evidence_date: string;
  /** Employee ID of the person who owns the evidence. */
  evidence_owner: string;
  /** Description of the remediation plan if non-compliant. */
  remediation_plan: string;
  /** Employee ID of the person responsible for remediation. */
  remediation_owner: string;
  /** ISO-8601 date by which remediation must be completed. */
  remediation_deadline: string;
  /** Description of the business risk if this requirement remains non-compliant. */
  risk_if_non_compliant: string;
  /** ISO-8601 date of the next scheduled audit for this requirement. */
  next_audit_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 12: LegalMatter (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A legal matter — litigation, regulatory inquiry, IP dispute, employment issue,
 * or contract dispute.
 */
export interface LegalMatter {
  /** Unique matter identifier. */
  matter_id: string;
  /** Short name of the legal matter. */
  matter_name: string;
  /** Type of legal matter. */
  matter_type: "litigation" | "regulatory" | "ip" | "employment" | "contract" | "dispute";
  /** Current status of the matter. */
  status: "open" | "investigating" | "settled" | "closed";
  /** ISO-8601 date when the matter was filed or initiated. */
  filed_date: string;
  /** ISO-8601 date when the matter was resolved. Null if still open. */
  resolution_date: string | null;
  /** Name of the opposing party. */
  opposing_party: string;
  /** Name or firm of opposing counsel. */
  opposing_counsel: string;
  /** Claim amount in USD. */
  claim_amount_usd: number;
  /** Settlement or resolution amount in USD. Zero if not applicable. */
  settlement_amount_usd: number;
  /** Employee ID of the assigned attorney (internal or external). */
  assigned_attorney: string;
  /** ISO-8601 date when the matter was assigned. */
  assigned_date: string;
  /** Assessed risk level of the matter. */
  risk_level: "low" | "medium" | "high" | "critical";
  /** Description of the potential business impact. */
  business_impact: string;
  /** Free-form notes on the matter. */
  notes: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 13: IntellectualProperty (12 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An intellectual property asset — patents, trademarks, copyrights, or trade secrets.
 */
export interface IntellectualProperty {
  /** Unique IP asset identifier. */
  ip_id: string;
  /** Type of intellectual property. */
  ip_type: "patent" | "trademark" | "copyright" | "trade_secret";
  /** Title or name of the IP asset. */
  title: string;
  /** Detailed description of the IP. */
  description: string;
  /** Official registration or application number. Empty string if not yet filed. */
  registration_number: string;
  /** Current registration status. */
  status: "pending" | "registered" | "expired" | "abandoned";
  /** ISO-8601 date when the application was filed. */
  filing_date: string;
  /** ISO-8601 date when the IP was officially registered. Null if pending. */
  registration_date: string | null;
  /** ISO-8601 date when the IP protection expires. Null if perpetual. */
  expiry_date: string | null;
  /** Legal jurisdiction, e.g. "US", "EU", "UK". */
  jurisdiction: string;
  /** Name of the owning legal entity. */
  owner_entity: string;
  /** ID of the linked product (if any). */
  linked_product: string | null;
  /** ID of the linked product feature (if any). */
  linked_feature: string | null;
}

// ═════════════════════════════════════════════════════════════════════════════
// Domain 4: Founder Ops (Executive Operations)
// ═════════════════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────────────────────────────
// Table 14: CompanyOKR (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A company-level OKR (Objective and Key Results). Tracks strategic objectives
 * set by leadership each quarter.
 */
export interface CompanyOKR {
  /** Unique OKR identifier. */
  okr_id: string;
  /** The objective statement — qualitative and aspirational. */
  objective: string;
  /** Detailed description of the objective and its strategic importance. */
  description: string;
  /** Functional category of the OKR. */
  category: "growth" | "product" | "operational" | "financial" | "people";
  /** Employee ID of the OKR owner. */
  owner_id: string;
  /** Display name of the OKR owner. */
  owner_name: string;
  /** The quarter this OKR covers, e.g. "Q3". */
  quarter: string;
  /** The year this OKR covers, e.g. "2026". */
  year: string;
  /** Current status of the OKR. */
  status: "active" | "achieved" | "at_risk" | "missed";
  /** Overall progress as a percentage (0–100). */
  progress_percent: number;
  /** Owner's confidence level in achieving the OKR. */
  confidence_level: "high" | "medium" | "low";
  /** List of key results that define success for this objective. */
  key_results: string[];
  /** Current measured values for each key result (parallel array to key_results). */
  key_result_values: string[];
  /** Departments contributing to or impacted by this OKR. */
  linked_departments: string[];
  /** Known blockers preventing progress. */
  blockers: string;
  /** Free-form notes on progress, context, or decisions. */
  notes: string;
  /** ISO-8601 date of the last review of this OKR. */
  last_review_date: string;
  /** ISO-8601 date of the next scheduled review. */
  next_review_date: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 15: BoardGovernance (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A board governance item — board meetings, committee sessions, investor updates,
 * or policy decisions.
 */
export interface BoardGovernance {
  /** Unique governance item identifier. */
  item_id: string;
  /** Type of governance item. */
  item_type: "board_meeting" | "committee" | "investor_update" | "policy";
  /** Title of the item. */
  title: string;
  /** Detailed description or agenda. */
  description: string;
  /** Current status. */
  status: "planned" | "in_progress" | "completed";
  /** ISO-8601 date of the meeting or event. */
  meeting_date: string;
  /** List of attendee names or emails. */
  attendees: string[];
  /** URL to the pre-read materials or deck. */
  materials_url: string;
  /** URL to the meeting minutes or recording. */
  minutes_url: string;
  /** Decisions made during the meeting. */
  decisions_made: string[];
  /** Action items resulting from the meeting. */
  action_items: string[];
  /** ISO-8601 date by which follow-up actions should be completed. */
  follow_up_date: string;
  /** Employee ID of the item owner responsible for follow-up. */
  owner_id: string;
  /** Confidentiality classification. */
  confidentiality_level: "public" | "internal" | "board_only";
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 16: StrategicInitiative (16 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A strategic initiative — market expansion, product launch, partnership,
 * fundraise, or M&A activity.
 */
export interface StrategicInitiative {
  /** Unique initiative identifier. */
  initiative_id: string;
  /** Short name of the initiative. */
  initiative_name: string;
  /** Type of strategic initiative. */
  initiative_type: "market_expansion" | "product_launch" | "partnership" | "fundraise" | "m&a";
  /** Detailed description of the initiative. */
  description: string;
  /** The strategic rationale and expected business impact. */
  strategic_rationale: string;
  /** Current status of the initiative. */
  status: "proposed" | "approved" | "in_progress" | "completed" | "cancelled";
  /** ISO-8601 date when work began. */
  start_date: string;
  /** ISO-8601 target completion date. */
  target_date: string;
  /** ISO-8601 actual completion date. Null if not yet done. */
  actual_date: string | null;
  /** Total investment required in USD. */
  investment_usd: number;
  /** Expected return on investment in USD. */
  expected_return_usd: number;
  /** Employee ID of the initiative owner. */
  owner_id: string;
  /** Employee ID of the executive sponsor. */
  sponsor_id: string;
  /** IDs of company OKRs this initiative supports. */
  linked_okrs: string[];
  /** Departments involved in or impacted by this initiative. */
  linked_departments: string[];
  /** Assessed risk level. */
  risk_level: "low" | "medium" | "high" | "critical";
  /** Definition of what success looks like. */
  success_criteria: string;
  /** Key milestones and their target dates. */
  milestones: string[];
  /** Known blockers preventing progress. */
  blockers: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Table 17: InvestorRelations (14 fields)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An investor relations update — monthly updates, quarterly reports, board decks,
 * or cap table snapshots.
 */
export interface InvestorRelations {
  /** Unique update identifier. */
  update_id: string;
  /** Type of investor communications. */
  update_type: "monthly_update" | "quarterly_report" | "board_deck" | "cap_table";
  /** The period this update covers, e.g. "August 2026", "Q3 2026". */
  period: string;
  /** Title of the update. */
  title: string;
  /** Current status of the document. */
  status: "draft" | "review" | "sent";
  /** Total revenue for the period in USD. */
  revenue_usd: number;
  /** Annual Recurring Revenue in USD. */
  arr_usd: number;
  /** Monthly Recurring Revenue in USD. */
  mrr_usd: number;
  /** Monthly cash burn rate in USD. */
  burn_rate_usd: number;
  /** Number of months of runway remaining at current burn rate. */
  runway_months: number;
  /** Total company headcount as of the period end. */
  headcount: number;
  /** Key business metrics highlighted in the update. */
  key_metrics: string[];
  /** Key highlights and wins for the period. */
  key_highlights: string[];
  /** ISO-8601 date when the update was sent to recipients. Null if not yet sent. */
  sent_date: string | null;
  /** List of recipient names or emails. */
  recipients: string[];
  /** URL to the published document. */
  document_url: string;
}
