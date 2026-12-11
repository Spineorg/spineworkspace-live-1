import { describe, expect, it } from "vitest";
import {
  CANONICAL_OBJECT_TYPES,
  type AccountEntity,
  type OpportunityEntity,
  type TicketEntity,
} from "./business-entities.js";
import {
  CANONICAL_BUSINESS_FIELDS,
  DEVELOPMENT_SPINE_SCHEMA,
  getKPIsByDomain,
  validateBusinessContextFields,
} from "./tenant-schema.js";

describe("Canonical Business Objects & Real Business Context Fields", () => {
  it("defines all 40 canonical objects from Canon 6.1 §C", () => {
    expect(CANONICAL_OBJECT_TYPES).toHaveLength(40);
    expect(CANONICAL_OBJECT_TYPES).toContain("Organization");
    expect(CANONICAL_OBJECT_TYPES).toContain("Account");
    expect(CANONICAL_OBJECT_TYPES).toContain("Person");
    expect(CANONICAL_OBJECT_TYPES).toContain("Lead");
    expect(CANONICAL_OBJECT_TYPES).toContain("Opportunity");
    expect(CANONICAL_OBJECT_TYPES).toContain("Contract");
    expect(CANONICAL_OBJECT_TYPES).toContain("Subscription");
    expect(CANONICAL_OBJECT_TYPES).toContain("Product");
    expect(CANONICAL_OBJECT_TYPES).toContain("Order");
    expect(CANONICAL_OBJECT_TYPES).toContain("Invoice");
    expect(CANONICAL_OBJECT_TYPES).toContain("Ticket");
    expect(CANONICAL_OBJECT_TYPES).toContain("Interaction");
    expect(CANONICAL_OBJECT_TYPES).toContain("Task");
    expect(CANONICAL_OBJECT_TYPES).toContain("Work");
    expect(CANONICAL_OBJECT_TYPES).toContain("Project");
    expect(CANONICAL_OBJECT_TYPES).toContain("Campaign");
    expect(CANONICAL_OBJECT_TYPES).toContain("Employee");
    expect(CANONICAL_OBJECT_TYPES).toContain("Feature");
    expect(CANONICAL_OBJECT_TYPES).toContain("EngineeringIssue");
    expect(CANONICAL_OBJECT_TYPES).toContain("Release");
    expect(CANONICAL_OBJECT_TYPES).toContain("KnowledgeRecord");
    expect(CANONICAL_OBJECT_TYPES).toContain("KPI");
    expect(CANONICAL_OBJECT_TYPES).toContain("Signal");
    expect(CANONICAL_OBJECT_TYPES).toContain("Decision");
    expect(CANONICAL_OBJECT_TYPES).toContain("Commitment");
  });

  it("covers real business fields across all 13 enterprise domains", () => {
    const domains = new Set(CANONICAL_BUSINESS_FIELDS.map((f) => f.domain).filter(Boolean));
    expect(domains.has("Executive")).toBe(true);
    expect(domains.has("Sales")).toBe(true);
    expect(domains.has("RevOps")).toBe(true);
    expect(domains.has("CustomerSuccess")).toBe(true);
    expect(domains.has("Support")).toBe(true);
    expect(domains.has("Marketing")).toBe(true);
    expect(domains.has("Finance")).toBe(true);
    expect(domains.has("Operations")).toBe(true);
    expect(domains.has("Product")).toBe(true);
    expect(domains.has("Engineering")).toBe(true);
    expect(domains.has("People")).toBe(true);
    expect(domains.has("Legal")).toBe(true);
    expect(domains.has("Platform")).toBe(true);
  });

  it("validates mandatory business context fields on entities", () => {
    const validAccount: AccountEntity = {
      account_name: "Acme Corp",
      account_type: "customer",
      customer_status: "active",
      health_score: 88,
      renewal_date: "2027-01-15",
      arr: 50000,
      mrr: 4166,
      segment: "enterprise",
    };

    const validation = validateBusinessContextFields(
      "Account",
      validAccount,
      DEVELOPMENT_SPINE_SCHEMA
    );
    expect(validation.valid).toBe(true);
    expect(validation.missing_fields).toHaveLength(0);

    const invalidAccount = {
      account_name: "Acme Corp",
      // missing health_score and renewal_date which are required for CustomerSuccess Account context
    };

    const invalidValidation = validateBusinessContextFields(
      "Account",
      invalidAccount,
      DEVELOPMENT_SPINE_SCHEMA
    );
    expect(invalidValidation.valid).toBe(false);
    expect(invalidValidation.missing_fields).toContain("health_score");
    expect(invalidValidation.missing_fields).toContain("renewal_date");
  });

  it("validates Opportunity business context fields", () => {
    const validOpportunity: OpportunityEntity = {
      opportunity_name: "Acme Expansion Q3",
      account_id: "acc_123",
      owner_id: "usr_456",
      amount: 120000,
      currency: "USD",
      stage: "proposal",
      probability: 75,
      forecast_category: "commit",
      expected_close_date: "2026-11-30",
    };

    const result = validateBusinessContextFields(
      "Opportunity",
      validOpportunity,
      DEVELOPMENT_SPINE_SCHEMA
    );
    expect(result.valid).toBe(true);
  });

  it("validates Ticket business context fields", () => {
    const validTicket: TicketEntity = {
      ticket_number: "TCK-1042",
      subject: "SSO Login failure on mobile",
      type: "incident",
      status: "open",
      priority: "high",
      category: "Authentication",
      created_at: new Date().toISOString(),
      sla_due_at: "2026-09-04T18:00:00Z",
      sla_status: "within_sla",
    };

    const result = validateBusinessContextFields("Ticket", validTicket, DEVELOPMENT_SPINE_SCHEMA);
    expect(result.valid).toBe(true);
  });

  it("resolves KPIs by domain correctly", () => {
    const salesKPIs = getKPIsByDomain("Sales");
    expect(salesKPIs.length).toBeGreaterThan(0);
    const keys = salesKPIs.map((k) => k.metric_key);
    expect(keys).toContain("pipeline_value");
    expect(keys).toContain("win_rate");

    const execKPIs = getKPIsByDomain("Executive");
    expect(execKPIs.map((k) => k.metric_key)).toContain("arr");
    expect(execKPIs.map((k) => k.metric_key)).toContain("nrr");
    expect(execKPIs.map((k) => k.metric_key)).toContain("runway");
  });
});
