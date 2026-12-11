import { describe, it, expect } from "vitest";
import { createBaseAccount } from "./account-base-schema.js";
import {
  UnifiedAccountHub,
  DepartmentalProjectionEngine,
  RevenueSatellite,
  CustomerSuccessSatellite,
  SupportSatellite,
  FinanceSatellite,
} from "./domain-satellite-schemas.js";

describe("Domain Satellites & Departmental Projection Engine", () => {
  const baseAccount = createBaseAccount({
    id: "acc_hub_100",
    tenant_id: "ten_live",
    name: "Stripe International",
    domain: "stripe.com",
    lifecycle_stage: "customer",
    kpis: {
      arr: 350000,
      health_score: 55, // Danger zone
      open_tickets_count: 5,
      unresolved_critical_incidents: 1,
    },
  });

  const revenueSat: RevenueSatellite = {
    account_id: baseAccount.id,
    pipeline_total_value: 120000,
    weighted_pipeline_value: 84000,
    active_opportunities: [
      {
        id: "opp_exp_01",
        account_id: baseAccount.id,
        name: "Enterprise Add-on Seats",
        stage: "negotiation",
        amount: 120000,
        currency: "USD",
        close_date: "2026-09-30",
        probability: 0.7,
        owner_id: "usr_ae_01",
        type: "expansion",
        source_system: "salesforce",
        source_id: "sf_opp_111",
      },
    ],
    primary_contact_ids: ["ct_01", "ct_02"],
    competitor_mentions: [],
  };

  const csSat: CustomerSuccessSatellite = {
    account_id: baseAccount.id,
    health_score: 55,
    health_category: "at_risk",
    churn_probability: 0.45,
    milestones: [
      {
        id: "ms_01",
        name: "SSO Configuration",
        status: "completed",
        due_date: "2026-08-01",
      },
      {
        id: "ms_02",
        name: "ERP Data Ingestion",
        status: "delayed",
        due_date: "2026-08-20",
      },
    ],
    csm_sentiment_score: 2,
    renewal_sentiment: "critical",
  };

  const supportSat: SupportSatellite = {
    account_id: baseAccount.id,
    open_tickets_count: 5,
    unresolved_critical_incidents: 1,
    tickets: [
      {
        id: "tkt_01",
        account_id: baseAccount.id,
        ticket_number: "ZD-9988",
        subject: "Webhook latency spike on live checkout",
        status: "open",
        priority: "urgent",
        sla_breached: true,
        created_at: "2026-09-04T08:00:00Z",
        source_system: "zendesk",
      },
    ],
    average_resolution_hours: 6.5,
    first_response_sla_compliance_percent: 88.0,
  };

  const financeSat: FinanceSatellite = {
    account_id: baseAccount.id,
    annual_recurring_revenue: 350000,
    monthly_recurring_revenue: 29166,
    payment_status: "overdue",
    overdue_balance: 15000,
    days_sales_outstanding: 45,
    invoices: [
      {
        id: "inv_901",
        account_id: baseAccount.id,
        invoice_number: "INV-2026-009",
        amount: 15000,
        currency: "USD",
        status: "overdue",
        due_date: "2026-08-15",
      },
    ],
  };

  const hub: UnifiedAccountHub = {
    base_account: baseAccount,
    revenue: revenueSat,
    customer_success: csSat,
    support: supportSat,
    finance: financeSat,
  };

  it("composes a Sales lens projection prioritizing revenue pipeline and raising support warnings", () => {
    const projection = DepartmentalProjectionEngine.composeProjection(hub, "Sales");

    expect(projection.lens).toBe("Sales");
    expect(projection.account_name).toBe("Stripe International");
    expect(projection.primary_kpis.pipeline_value).toBe(120000);
    expect(projection.primary_kpis.weighted_pipeline).toBe(84000);
    expect(projection.focus_records.opportunities).toHaveLength(1);

    // Cross-domain alert: open tickets count > 3 triggers deal alert
    expect(projection.ambient_alerts).toContain("High support backlog on deal account");
  });

  it("composes a Customer Success lens projection focusing on health degradation and milestones", () => {
    const projection = DepartmentalProjectionEngine.composeProjection(hub, "CustomerSuccess");

    expect(projection.lens).toBe("CustomerSuccess");
    expect(projection.primary_kpis.health_score).toBe(55);
    expect(projection.primary_kpis.health_category).toBe("at_risk");
    expect(projection.primary_kpis.churn_risk).toBe(0.45);
    expect(projection.focus_records.milestones).toHaveLength(2);
    expect(projection.ambient_alerts[0]).toContain("Account health in danger zone");
  });

  it("composes a Support lens projection emphasizing critical incidents and SLA breach", () => {
    const projection = DepartmentalProjectionEngine.composeProjection(hub, "Support");

    expect(projection.lens).toBe("Support");
    expect(projection.primary_kpis.open_tickets).toBe(5);
    expect(projection.primary_kpis.critical_incidents).toBe(1);
    expect(projection.ambient_alerts).toContain(
      "Active P0/P1 incident requires escalation response"
    );
  });

  it("composes a Finance lens projection tracking collections, overdue invoices, and DSO", () => {
    const projection = DepartmentalProjectionEngine.composeProjection(hub, "Finance");

    expect(projection.lens).toBe("Finance");
    expect(projection.primary_kpis.arr).toBe(350000);
    expect(projection.primary_kpis.overdue_balance).toBe(15000);
    expect(projection.primary_kpis.dso).toBe(45);
    expect(projection.ambient_alerts).toContain("Overdue invoices detected");
  });
});
