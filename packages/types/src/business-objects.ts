/**
 * Business Objects: Domain-agnostic, connector-independent operational entities.
 * These define what canonical fields each entity type (opportunity, account, contact, etc.)
 * has, and they're paired with merge field registries that collapse connector-specific
 * raw fields into these canonical fields.
 *
 * The merge field registry (in merge-fields.ts) is the linchpin: it maps
 * {connector}.{raw_field} → entity.canonical_field, enabling any connector to
 * contribute to any business object without schema changes.
 */

import { z } from "zod";

/**
 * OPPORTUNITY: Represents a sales deal / commercial opportunity.
 * Canonical fields that every opportunity has, unified from Freshsales, Apollo,
 * Gmail, Razorpay, Stripe, Zoom, Cal, and other connectors.
 */
export const OpportunityFields = {
  // Identity
  id: z.string().uuid().describe("Spine-assigned opportunity ID"),
  account_id: z.string().uuid().describe("Link to the Account (business object)"),
  title: z.string().describe("Deal name / Opportunity title"),
  description: z.string().optional().describe("Deal context / qualification notes"),

  // CRM state
  stage: z
    .enum([
      "prospecting",
      "qualification",
      "proposal",
      "negotiation",
      "commitment",
      "closed_won",
      "closed_lost",
    ])
    .describe("Pipeline stage"),
  probability: z.number().min(0).max(100).describe("Close probability (%)"),

  // Monetary
  value: z.number().min(0).optional().describe("Deal amount in USD, from merge field"),
  arr: z.number().min(0).optional().describe("Annual Recurring Revenue if subscription"),

  // Ownership
  owner_id: z.string().optional().describe("Sales rep ID (merged from CRM systems)"),
  owner_name: z.string().optional().describe("Owner name for display"),

  // Champion + Stakeholders
  primary_contact_id: z.string().optional().describe("Link to primary Contact"),
  decision_maker_id: z.string().optional().describe("Link to Contact with buying authority"),
  stakeholders: z.array(z.string()).optional().describe("Contact IDs of all involved parties"),

  // Timeline
  created_date: z.coerce.date().optional().describe("When the deal was created"),
  close_date: z.coerce.date().optional().describe("Expected close date"),
  days_in_stage: z.number().optional().describe("How long in current stage (computed)"),

  // Engagement signals (from Gmail, Zoom, Cal, Freshsales activity)
  last_activity_date: z.coerce
    .date()
    .optional()
    .describe("Last email / meeting / activity date (merge field)"),
  email_thread_count: z.number().min(0).optional().describe("Email threads with this account"),
  email_open_count: z.number().min(0).optional().describe("Emails opened by recipients"),
  email_reply_count: z.number().min(0).optional().describe("Email replies received"),
  meeting_count: z.number().min(0).optional().describe("Meetings scheduled and held"),

  // Risk + Intelligence
  competitor: z.string().optional().describe("Known competitor in this deal"),
  risk_score: z.number().min(0).max(100).optional().describe("Overall deal loss risk"),

  // Payment bridge (post-close)
  payment_status: z
    .enum(["not_applicable", "unpaid", "partially_paid", "paid"])
    .optional()
    .describe("Payment state after close"),
  invoice_id: z.string().optional().describe("Link to Invoice"),
  subscription_id: z.string().optional().describe("Subscription ID if recurring"),

  // Operational
  next_step: z.string().optional().describe("Recommended next action"),
  next_step_date: z.coerce.date().optional().describe("When next step should happen"),

  // Timestamps
  created_at: z.date(),
  updated_at: z.date(),
  synced_at: z.date().optional().describe("Last sync from connectors"),
} as const;

export const OpportunitySchema = z.object(OpportunityFields);
export type Opportunity = z.infer<typeof OpportunitySchema>;

/**
 * ACCOUNT: Represents a company or customer account.
 * Canonical fields unified from Salesforce, HubSpot, Freshsales, Apollo, Razorpay, Stripe.
 */
export const AccountFields = {
  // Identity
  id: z.string().uuid().describe("Spine-assigned account ID"),
  domain: z
    .string()
    .optional()
    .describe("Normalized company domain (primary account key for merge)"),
  name: z.string().describe("Company / account name"),

  // Company info
  industry: z.string().optional().describe("Industry vertical (merge field)"),
  employee_count: z.number().min(0).optional().describe("Number of employees"),
  revenue: z.number().min(0).optional().describe("Annual revenue (USD)"),
  founded_year: z.number().optional().describe("Company founded year"),

  // Financial state (Razorpay, Stripe, Freshsales)
  arr: z.number().min(0).optional().describe("Annual Recurring Revenue"),
  mrr: z.number().min(0).optional().describe("Monthly Recurring Revenue"),
  segment: z.string().optional().describe("Customer segment tier (merge field)"),

  // Relationship health (CSM signals)
  health_score: z.number().min(0).max(100).optional().describe("Overall health (computed)"),
  churn_risk: z.number().min(0).max(100).optional().describe("Churn risk score"),
  sentiment: z
    .enum(["positive", "neutral", "negative", "at_risk"])
    .optional()
    .describe("Recent interaction sentiment"),

  // Timeline
  created_date: z.coerce.date().optional().describe("When account was created"),
  last_activity_date: z.coerce.date().optional().describe("Last activity (merge field)"),
  renewal_date: z.coerce.date().optional().describe("Contract renewal date"),

  // Operational
  owner_id: z.string().optional().describe("Account owner (from CRM)"),
  executive_sponsor_id: z.string().optional().describe("Executive sponsor Contact ID"),

  created_at: z.date(),
  updated_at: z.date(),
  synced_at: z.date().optional(),
} as const;

export const AccountSchema = z.object(AccountFields);
export type Account = z.infer<typeof AccountSchema>;

/**
 * CONTACT: Represents a person (buyer, influencer, decision-maker).
 * Canonical fields unified from CRMs, Apollo, Gmail contact metadata.
 */
export const ContactFields = {
  // Identity
  id: z.string().uuid().describe("Spine-assigned contact ID"),
  email: z.string().email().describe("Primary email (identity merge key)"),
  name: z.string().describe("Full name"),
  title: z.string().optional().describe("Job title (from Apollo, CRM)"),

  // Role in org
  account_id: z.string().optional().describe("Link to Account"),
  department: z.string().optional().describe("Department (merge field)"),
  seniority: z
    .enum(["c_suite", "vp", "director", "manager", "individual_contributor", "other"])
    .optional()
    .describe("Seniority level"),
  decision_maker: z.boolean().optional().describe("Is this person a decision maker?"),

  // Engagement
  last_contacted: z.coerce.date().optional().describe("Last contact date (merge field)"),
  email_open_count: z.number().min(0).optional().describe("Emails opened"),
  email_reply_count: z.number().min(0).optional().describe("Email replies sent"),
  meeting_count: z.number().min(0).optional().describe("Meetings attended"),

  // Contact info
  phone: z.string().optional().describe("Phone number"),
  linkedin_url: z.string().url().optional().describe("LinkedIn profile URL"),

  created_at: z.date(),
  updated_at: z.date(),
  synced_at: z.date().optional(),
} as const;

export const ContactSchema = z.object(ContactFields);
export type Contact = z.infer<typeof ContactSchema>;

/**
 * Exported business object definitions.
 * Each defines the canonical fields that should exist for that entity type,
 * independent of which connectors feed it data.
 */
export const BusinessObjects = {
  opportunity: {
    entity_type: "opportunity",
    canonical_fields: OpportunityFields,
    schema: OpportunitySchema,
    description:
      "A potential sale: unified from Freshsales, Apollo, Gmail, Razorpay, Stripe, Zoom, Cal",
  },
  account: {
    entity_type: "account",
    canonical_fields: AccountFields,
    schema: AccountSchema,
    description:
      "A company/customer account: unified from Salesforce, HubSpot, Freshsales, Apollo, Razorpay, Stripe",
  },
  contact: {
    entity_type: "contact",
    canonical_fields: ContactFields,
    schema: ContactSchema,
    description: "A person: unified from CRMs, Apollo, Gmail, LinkedIn",
  },
} as const;
