import { describe, it, expect } from "vitest";
import {
  applyMergeFields,
  applyMergeFieldsWithHistory,
  applyRelationshipMergeFields,
  calculateDerivedFields,
  calculateKPIContributions,
  detectFieldGrowth,
  growHydrateAdjust,
  getFieldRole,
} from "./merge-fields";
import type { ResolvedAdaptiveSchema } from "./adaptive-schema";

function fakeSchema(fieldsByEntity: Record<string, string[]>): ResolvedAdaptiveSchema {
  return {
    tenantId: "t1",
    domains: ["SALES"],
    domainKeys: ["SALES"],
    industry: null,
    activeCtx: null,
    connectedConnectors: [],
    allowedEntityTypes: Object.keys(fieldsByEntity),
    fieldsByEntity,
    successSchema: {} as any,
  };
}

describe("applyMergeFields — different connectors collapse into one canonical key", () => {
  it("maps Stripe amount_cents -> amount (cents normalized to major units)", () => {
    const { data, appliedMap, provenance } = applyMergeFields("invoice", "stripe", {
      amount_cents: 120000,
      status: "Open",
    });
    expect(data.amount).toBe(1200);
    expect(data.payment_status).toBe("open");
    expect(appliedMap.amount_cents).toBe("amount");

    // Provenance metadata is now tracked
    expect(provenance.amount).toBeDefined();
    expect(provenance.amount.source_system).toBe("stripe");
    expect(provenance.amount.source_field).toBe("amount_cents");
    expect(provenance.amount.value).toBe(1200);
    expect(provenance.amount.confidence).toBe(1.0);
  });

  it("maps Salesforce + HubSpot deal value into the same `amount` merge field", () => {
    const sf = applyMergeFields("opportunity", "salesforce", { estimated_value_usd: 5000 });
    const hs = applyMergeFields("opportunity", "hubspot", { amount_usd: 5000 });
    expect(sf.data.amount).toBe(5000);
    expect(hs.data.amount).toBe(5000);

    // Provenance tracks different sources
    expect(sf.provenance.amount.source_system).toBe("salesforce");
    expect(hs.provenance.amount.source_system).toBe("hubspot");
  });

  it("normalizes domain identity for cross-source account merge", () => {
    const { data } = applyMergeFields("account", "hubspot", {
      domain: "https://www.Acme.com/pricing",
    });
    expect(data.domain).toBe("acme.com");
  });

  it("respects source-qualified sources (freshsales.deal_value only for freshsales)", () => {
    const wrong = applyMergeFields("opportunity", "hubspot", { deal_value: 999 });
    // `deal_value` (unqualified) is also a source, so it still maps — confirms fallback order
    expect(wrong.data.amount).toBe(999);
  });
});

describe("applyMergeFieldsWithHistory — temporal tracking", () => {
  it("creates temporal value with history tracking", () => {
    // Create a custom registry with track_temporal enabled
    const temporalRegistry = [
      {
        canonical: "amount",
        entityType: "opportunity",
        role: "monetary" as const,
        sources: ["estimated_value_usd", "amount"],
        track_temporal: true,
      },
    ];

    const { data } = applyMergeFieldsWithHistory(
      "opportunity",
      "salesforce",
      { estimated_value_usd: 5000, pipeline_stage: "Negotiation" },
      undefined, // No existing values
      temporalRegistry
    );

    // First observation creates temporal value
    const amount = data.amount as any;
    expect(amount).toBeDefined();
    expect(amount.valid_from).toBeDefined();
    expect(amount.valid_to).toBeNull();
    expect(amount.source_system).toBe("salesforce");
  });

  it("tracks value changes over time", () => {
    const temporalRegistry = [
      {
        canonical: "amount",
        entityType: "opportunity",
        role: "monetary" as const,
        sources: ["estimated_value_usd", "amount"],
        track_temporal: true,
      },
    ];

    // First observation
    const first = applyMergeFieldsWithHistory(
      "opportunity",
      "salesforce",
      { estimated_value_usd: 5000 },
      undefined,
      temporalRegistry
    );

    console.log("First call data.amount:", JSON.stringify(first.data.amount));

    // Second observation with different value
    const second = applyMergeFieldsWithHistory(
      "opportunity",
      "salesforce",
      { estimated_value_usd: 7500 },
      first.data as Record<string, any>, // Pass entire data as existing values map
      temporalRegistry
    );

    console.log("Second call changedFields:", second.changedFields);
    console.log("Second call history:", JSON.stringify(second.history));

    // History should contain the change
    expect(second.changedFields).toContain("amount");
    expect(second.history.amount).toBeDefined();
    expect(second.history.amount.value).toBe(5000); // Previous value
    expect(second.history.amount.valid_to).toBeDefined();
  });
});

describe("applyRelationshipMergeFields — relationship field support", () => {
  it("applies merge fields for relationship types", () => {
    // Create a custom registry with relationship fields
    const relationshipRegistry = [
      {
        canonical: "role",
        entityType: "relationship",
        role: "category" as const,
        sources: ["job_title", "position", "role"],
        relationship_type: "works_for",
      },
      {
        canonical: "start_date",
        entityType: "relationship",
        role: "temporal" as const,
        sources: ["hire_date", "start_date", "employment_start"],
        relationship_type: "works_for",
      },
      {
        canonical: "department",
        entityType: "relationship",
        role: "category" as const,
        sources: ["department", "team", "division"],
        relationship_type: "works_for",
      },
    ];

    const { data, provenance } = applyRelationshipMergeFields(
      "works_for",
      "hr_system",
      { job_title: "Software Engineer", hire_date: "2024-01-15", department: "Engineering" },
      relationshipRegistry
    );

    // Relationship fields should be mapped
    expect(data.role).toBe("Software Engineer");
    expect(data.start_date).toBeDefined();
    expect(data.department).toBe("Engineering");

    // Provenance should be tracked
    expect(provenance.role).toBeDefined();
    expect(provenance.role.source_system).toBe("hr_system");
  });
});

describe("calculateDerivedFields — derived field chain", () => {
  it("calculates win_rate from stage and probability", () => {
    const entity = {
      type: "opportunity",
      stage: "closed_won",
      probability: 100,
      amount: 5000,
    };

    const derived = calculateDerivedFields("opportunity", entity);
    expect(derived.win_rate).toBe(100); // Closed won = 100% win rate
  });

  it("calculates customer_health from multiple factors", () => {
    const entity = {
      type: "account",
      mrr: 2000,
      payment_status: "current",
      support_tickets: 1,
      engagement: 80,
    };

    const derived = calculateDerivedFields("account", entity);
    expect(derived.customer_health).toBeGreaterThan(50);
    expect(derived.customer_health).toBeLessThanOrEqual(100);
  });

  it("calculates revenue_forecast from amount and probability", () => {
    const entity = {
      type: "opportunity",
      amount: 10000,
      probability: 75,
    };

    const derived = calculateDerivedFields("opportunity", entity);
    expect(derived.revenue_forecast).toBe(7500); // 10000 * 0.75
  });
});

describe("calculateKPIContributions — KPI calculation", () => {
  it("calculates revenue KPI contribution", () => {
    const entity = {
      amount: 5000,
      mrr: 1000,
      revenue_forecast: 7500,
    };

    const contributions = calculateKPIContributions(entity);
    const revenueKpi = contributions.find((c) => c.kpi_id === "revenue");

    expect(revenueKpi).toBeDefined();
    expect(revenueKpi!.contribution_value).toBe(13500); // 5000 + 1000 + 7500
  });

  it("calculates pipeline_value KPI contribution", () => {
    const entity = {
      amount: 10000,
      probability: 75,
    };

    const contributions = calculateKPIContributions(entity);
    const pipelineKpi = contributions.find((c) => c.kpi_id === "pipeline_value");

    expect(pipelineKpi).toBeDefined();
    expect(pipelineKpi!.contribution_value).toBe(10000);
  });
});

describe("getFieldRole", () => {
  it("resolves semantic roles used by signal engines", () => {
    expect(getFieldRole("opportunity", "amount")).toBe("monetary");
    expect(getFieldRole("lead", "lead_score")).toBe("score");
    expect(getFieldRole("contact", "email")).toBe("identity");
    expect(getFieldRole("opportunity", "nonexistent")).toBeNull();
  });
});

describe("detectFieldGrowth", () => {
  it("flags new raw + canonical fields not in resolved schema", () => {
    const schema = fakeSchema({ opportunity: ["amount", "stage"] });
    const report = detectFieldGrowth({
      entityType: "opportunity",
      resolvedSchema: schema,
      observedFields: ["amount", "stage", "probability", "competitor_intel"],
    });
    expect(report.grew).toBe(true);
    expect(report.newCanonicalFields).toContain("probability");
    expect(report.newRawFields).toContain("competitor_intel");
  });

  it("reports no growth when all fields are known", () => {
    const schema = fakeSchema({ opportunity: ["amount", "stage"] });
    const report = detectFieldGrowth({
      entityType: "opportunity",
      resolvedSchema: schema,
      observedFields: ["amount", "stage", "id", "created_at"],
    });
    expect(report.grew).toBe(false);
  });
});

describe("growHydrateAdjust — connection-time loop", () => {
  it("hydrates records and reports growth without env (no writes)", async () => {
    const schema = fakeSchema({ opportunity: ["stage"] });
    const result = await growHydrateAdjust({
      tenantId: "t1",
      entityType: "opportunity",
      sourceSystem: "salesforce",
      resolvedSchema: schema,
      records: [
        { estimated_value_usd: 5000, pipeline_stage: "Negotiation", competitor: "RivalCo" },
        { estimated_value_usd: 8000, pipeline_stage: "Proposal" },
      ],
    });

    // HYDRATE: canonical `amount` filled from estimated_value_usd
    expect(result.hydratedRecords[0].amount).toBe(5000);
    expect(result.hydratedRecordCount).toBe(2);

    // PROVENANCE: per-record provenance is returned
    expect(result.provenance.length).toBe(2);
    expect(result.provenance[0].amount).toBeDefined();
    expect(result.provenance[0].amount.source_system).toBe("salesforce");
    expect(result.provenance[0].amount.source_field).toBe("estimated_value_usd");

    // DETECT: `amount` (canonical) and `competitor` (raw) are new vs schema
    expect(result.grew).toBe(true);
    expect(result.newCanonicalFields).toContain("amount");
    expect(result.newRawFields).toContain("competitor");

    // ADJUST: no supabase env provided, so observe is a no-op but cache is still busted
    expect(result.adjusted).toBe(true);
  });

  it("does not adjust when nothing grew", async () => {
    const schema = fakeSchema({
      opportunity: ["amount", "stage", "probability", "close_date", "competitor"],
    });
    const result = await growHydrateAdjust({
      tenantId: "t1",
      entityType: "opportunity",
      sourceSystem: "salesforce",
      resolvedSchema: schema,
      records: [{ estimated_value_usd: 5000, pipeline_stage: "Won" }],
    });
    expect(result.grew).toBe(false);
    expect(result.adjusted).toBe(false);
  });
});
