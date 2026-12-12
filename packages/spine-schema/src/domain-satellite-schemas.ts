/**
 * Departmental & Domain Satellite Schemas
 *
 * Implements Canon 6.1, 04-CANONICAL-END-TO-END-SPECIFICATION, and 05-STANDARD:
 * - Domain satellite contracts connecting directly to the Universal Account Anchor
 * - 7 Core Operational Domains: Revenue, CS, Support, Product, Finance, Communications, AI
 * - Departmental Projection Composition contracts
 */

import { BaseAccount } from "./account-base-schema.js";

// ─────────────────────────────────────────────────────────────────────────────
// 1. Revenue & Sales Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface OpportunityRecord {
  id: string;
  account_id: string;
  name: string;
  stage:
    | "prospecting"
    | "qualification"
    | "proposal"
    | "negotiation"
    | "closed_won"
    | "closed_lost";
  amount: number;
  currency: string;
  close_date: string;
  probability: number; // 0.0 to 1.0
  owner_id: string;
  type: "new_business" | "expansion" | "renewal";
  source_system: string;
  source_id: string;
}

export interface RevenueSatellite {
  account_id: string;
  pipeline_total_value: number;
  weighted_pipeline_value: number;
  active_opportunities: OpportunityRecord[];
  primary_contact_ids: string[];
  competitor_mentions: string[];
  last_deal_closed_at?: string;
  projected_close_quarter?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Customer Success Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface OnboardingMilestone {
  id: string;
  name: string;
  status: "pending" | "in_progress" | "completed" | "delayed";
  due_date: string;
  completed_at?: string;
}

export interface CustomerSuccessSatellite {
  account_id: string;
  health_score: number; // 0 to 100
  health_category: "critical" | "at_risk" | "healthy" | "champion";
  churn_probability: number; // 0.0 to 1.0
  milestones: OnboardingMilestone[];
  csm_sentiment_score: number; // 1 to 5
  last_qbr_date?: string;
  next_qbr_date?: string;
  primary_champion_name?: string;
  renewal_sentiment: "positive" | "neutral" | "negative" | "critical";
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Customer Support Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface SupportTicketRecord {
  id: string;
  account_id: string;
  ticket_number: string;
  subject: string;
  status: "new" | "open" | "pending" | "resolved" | "closed";
  priority: "low" | "medium" | "high" | "urgent";
  sla_breached: boolean;
  created_at: string;
  resolved_at?: string;
  source_system: string; // "zendesk" | "intercom" | "freshdesk"
}

export interface SupportSatellite {
  account_id: string;
  open_tickets_count: number;
  unresolved_critical_incidents: number;
  tickets: SupportTicketRecord[];
  average_resolution_hours: number;
  first_response_sla_compliance_percent: number;
  last_escalation_date?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Product & Engineering Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface ProductWorkItem {
  id: string;
  account_id: string;
  title: string;
  type: "feature_request" | "bug_report" | "performance" | "integration";
  status: "backlog" | "in_progress" | "in_review" | "shipped" | "rejected";
  severity?: "critical" | "major" | "minor";
  votes_or_requested_by_count: number;
  source_system: string; // "jira" | "linear" | "github"
}

export interface ProductSatellite {
  account_id: string;
  monthly_active_users: number;
  weekly_active_users: number;
  product_stickiness_dau_to_mau: number; // %
  license_utilization_rate: number; // %
  feature_adoption_rate: number;
  work_items: ProductWorkItem[];
  top_used_features: string[];
  last_product_activity_at?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Finance & Billing Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface InvoiceRecord {
  id: string;
  account_id: string;
  invoice_number: string;
  amount: number;
  currency: string;
  status: "draft" | "open" | "paid" | "overdue" | "void";
  due_date: string;
  paid_at?: string;
}

export interface FinanceSatellite {
  account_id: string;
  annual_recurring_revenue: number;
  monthly_recurring_revenue: number;
  payment_status: "current" | "overdue" | "grace_period" | "defaulted";
  overdue_balance: number;
  days_sales_outstanding: number;
  invoices: InvoiceRecord[];
  active_contract_start_date?: string;
  active_contract_end_date?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Communications & Context Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface CommunicationSummary {
  id: string;
  account_id: string;
  channel: "email" | "slack" | "zoom_call" | "gmeet" | "hubspot_note";
  snippet: string;
  sentiment_score: number; // -1.0 to 1.0
  occurred_at: string;
  participants: string[];
}

export interface CommunicationsSatellite {
  account_id: string;
  total_interactions_30d: number;
  recent_communications: CommunicationSummary[];
  days_since_last_interaction: number;
  average_sentiment_30d: number;
  primary_channel: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. AI & Continuity Domain Satellite
// ─────────────────────────────────────────────────────────────────────────────
export interface AIProposalRecord {
  proposal_id: string;
  account_id: string;
  title: string;
  summary: string;
  status: "pending_review" | "approved" | "rejected" | "executed";
  generated_by: string;
  confidence_score: number;
  created_at: string;
  approved_by?: string;
  approved_at?: string;
}

export interface AIExecutionSatellite {
  account_id: string;
  active_proposals: AIProposalRecord[];
  total_proposals_executed: number;
  acceptance_rate: number; // %
  last_autonomous_check_at: string;
  unresolved_signals_count: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified Account Hub with Satellites
// ─────────────────────────────────────────────────────────────────────────────
export interface UnifiedAccountHub {
  base_account: BaseAccount;
  revenue?: RevenueSatellite;
  customer_success?: CustomerSuccessSatellite;
  support?: SupportSatellite;
  product?: ProductSatellite;
  finance?: FinanceSatellite;
  communications?: CommunicationsSatellite;
  ai_execution?: AIExecutionSatellite;
}

// ─────────────────────────────────────────────────────────────────────────────
// Departmental Projection Contracts
// ─────────────────────────────────────────────────────────────────────────────
export type DepartmentLens =
  | "Sales"
  | "CustomerSuccess"
  | "Support"
  | "Product"
  | "Finance"
  | "Executive";

export interface DepartmentalProjectionContract {
  tenant_id: string;
  account_id: string;
  account_name: string;
  lens: DepartmentLens;
  primary_kpis: Record<string, number | string>;
  focus_records: Record<string, unknown[]>;
  ambient_alerts: string[];
  suggested_actions: string[];
  composed_at: string;
}

export class DepartmentalProjectionEngine {
  /**
   * Composes a specialized, role-authorized context projection from the Account Hub.
   */
  public static composeProjection(
    hub: UnifiedAccountHub,
    lens: DepartmentLens
  ): DepartmentalProjectionContract {
    const acc = hub.base_account;
    const now = new Date().toISOString();

    switch (lens) {
      case "Sales":
        return {
          tenant_id: acc.tenant_id,
          account_id: acc.id,
          account_name: acc.name,
          lens: "Sales",
          primary_kpis: {
            arr: acc.kpis.arr ?? hub.finance?.annual_recurring_revenue ?? 0,
            pipeline_value: hub.revenue?.pipeline_total_value ?? 0,
            weighted_pipeline: hub.revenue?.weighted_pipeline_value ?? 0,
            days_to_renewal: acc.kpis.days_to_renewal ?? 0,
            win_probability: acc.kpis.win_probability ?? 0.5,
          },
          focus_records: {
            opportunities: hub.revenue?.active_opportunities ?? [],
            recent_comms: hub.communications?.recent_communications ?? [],
          },
          ambient_alerts:
            acc.kpis.open_tickets_count > 3 ? ["High support backlog on deal account"] : [],
          suggested_actions: ["Review renewal proposal", "Confirm decision maker meeting"],
          composed_at: now,
        };

      case "CustomerSuccess":
        return {
          tenant_id: acc.tenant_id,
          account_id: acc.id,
          account_name: acc.name,
          lens: "CustomerSuccess",
          primary_kpis: {
            health_score: acc.kpis.health_score ?? hub.customer_success?.health_score ?? 80,
            health_category:
              acc.kpis.health_category ?? hub.customer_success?.health_category ?? "healthy",
            churn_risk: acc.kpis.churn_risk_score ?? hub.customer_success?.churn_probability ?? 0.1,
            open_tickets: acc.kpis.open_tickets_count,
            adoption_rate: acc.kpis.product_adoption_rate ?? 0.5,
          },
          focus_records: {
            milestones: hub.customer_success?.milestones ?? [],
            open_tickets: hub.support?.tickets ?? [],
          },
          ambient_alerts:
            (acc.kpis.health_score ?? 80) < 60
              ? ["Account health in danger zone. Churn risk elevated."]
              : [],
          suggested_actions: ["Schedule executive check-in", "Review open support tickets"],
          composed_at: now,
        };

      case "Support":
        return {
          tenant_id: acc.tenant_id,
          account_id: acc.id,
          account_name: acc.name,
          lens: "Support",
          primary_kpis: {
            open_tickets: acc.kpis.open_tickets_count,
            critical_incidents: acc.kpis.unresolved_critical_incidents,
            avg_resolution_hours: hub.support?.average_resolution_hours ?? 4.2,
            sla_compliance: hub.support?.first_response_sla_compliance_percent ?? 98.0,
          },
          focus_records: {
            tickets: hub.support?.tickets ?? [],
            pending_bug_fixes: hub.product?.work_items ?? [],
          },
          ambient_alerts:
            acc.kpis.unresolved_critical_incidents > 0
              ? ["Active P0/P1 incident requires escalation response"]
              : [],
          suggested_actions: ["Prioritize ticket resolution", "Notify CSM of patch deployment"],
          composed_at: now,
        };

      case "Finance":
        return {
          tenant_id: acc.tenant_id,
          account_id: acc.id,
          account_name: acc.name,
          lens: "Finance",
          primary_kpis: {
            arr: hub.finance?.annual_recurring_revenue ?? acc.kpis.arr ?? 0,
            mrr: hub.finance?.monthly_recurring_revenue ?? acc.kpis.mrr ?? 0,
            overdue_balance: hub.finance?.overdue_balance ?? acc.kpis.total_overdue_amount ?? 0,
            payment_status: hub.finance?.payment_status ?? acc.kpis.payment_status ?? "current",
            dso: hub.finance?.days_sales_outstanding ?? acc.kpis.days_sales_outstanding ?? 30,
          },
          focus_records: {
            invoices: hub.finance?.invoices ?? [],
          },
          ambient_alerts:
            (hub.finance?.overdue_balance ?? 0) > 0 ? ["Overdue invoices detected"] : [],
          suggested_actions: ["Send dunning follow-up", "Verify billing contact email"],
          composed_at: now,
        };

      case "Executive":
      default:
        return {
          tenant_id: acc.tenant_id,
          account_id: acc.id,
          account_name: acc.name,
          lens: "Executive",
          primary_kpis: {
            arr: acc.kpis.arr ?? 0,
            health_score: acc.kpis.health_score ?? 80,
            churn_risk: acc.kpis.churn_risk_score ?? 0.1,
            open_tickets: acc.kpis.open_tickets_count,
            active_proposals: hub.ai_execution?.active_proposals.length ?? 0,
          },
          focus_records: {
            opportunities: hub.revenue?.active_opportunities ?? [],
            critical_signals: hub.ai_execution?.active_proposals ?? [],
          },
          ambient_alerts: [],
          suggested_actions: ["Review cross-functional account summary"],
          composed_at: now,
        };
    }
  }
}
