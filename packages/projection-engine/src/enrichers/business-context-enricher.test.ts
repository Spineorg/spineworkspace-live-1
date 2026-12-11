/**
 * Business Context Enricher — Goal/KPI context tests (P0.1 / G47, G48, G53)
 */

import { describe, it, expect } from "vitest";
import { BusinessContextEnricher } from "./business-context-enricher";
import { findFabricatedFacts } from "../context/goal-context";

function makeRequest(tenantId = "tenant-abc", department = "customer-success") {
  return {
    tenant_id: tenantId,
    department,
    include: {},
    options: {},
  } as any;
}

function pipelineBinding(handlers: Record<string, () => Promise<Response>>) {
  return {
    fetch: async (url: string) => {
      for (const [path, handler] of Object.entries(handlers)) {
        if (url.includes(path)) return handler();
      }
      return new Response(JSON.stringify({}), { status: 404 });
    },
  };
}

describe("BusinessContextEnricher goal/KPI context", () => {
  it("A. missing state: no fabricated current values or measured_at", async () => {
    const enricher = new BusinessContextEnricher({});
    const ctx = await enricher.enrich([], makeRequest());

    expect(ctx.kpis.length).toBeGreaterThan(0);
    for (const kpi of ctx.kpis) {
      if (kpi.value_state === "source_required") {
        expect(kpi.current_value).toBeNull();
        expect(kpi.last_measured_at).toBeNull();
        expect(kpi.evaluation_status).toBe("unknown");
      }
    }
    expect(findFabricatedFacts(ctx.kpis, ctx.goals)).toEqual([]);
  });

  it("B. persisted context: KPI identity, values, timestamps, provenance survive", async () => {
    const pipeline = pipelineBinding({
      "/v1/spine/kpis": async () =>
        new Response(
          JSON.stringify({
            kpis: [
              {
                kpi_id: "kpi-tenant-abc-nrr-acct-001-monthly",
                tenant_id: "tenant-abc",
                metric_name: "Net Revenue Retention",
                metric_key: "nrr",
                value: 96,
                unit: "%",
                target_value: 110,
                trend: "down",
                direction: "higher_is_better",
                entity_type: "Account",
                entity_id: "acct-001",
                freshness_at: "2026-09-06T00:00:00.000Z",
                updated_at: "2026-09-06T00:00:00.000Z",
                created_at: "2026-08-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
      "/v1/spine/goals": async () => new Response(JSON.stringify({ goals: [] }), { status: 200 }),
    });

    const enricher = new BusinessContextEnricher({ PIPELINE: pipeline });
    const ctx = await enricher.enrich([], makeRequest());

    const firstClass = ctx.kpis.find(
      (k) => k.id === "firstclass_kpi-tenant-abc-nrr-acct-001-monthly"
    );
    expect(firstClass).toBeDefined();
    expect(firstClass!.current_value).toBe(96);
    expect(firstClass!.last_measured_at).toBe("2026-09-06T00:00:00.000Z");
    expect(firstClass!.updated_at).toBe("2026-09-06T00:00:00.000Z");
    expect(firstClass!.provenance?.source).toBe("persisted");
    expect(findFabricatedFacts(ctx.kpis, ctx.goals)).toEqual([]);
  });

  it("C. precedence: persisted tenant state wins over template configuration", async () => {
    const pipeline = pipelineBinding({
      "/v1/spine/kpis": async () =>
        new Response(
          JSON.stringify({
            kpis: [
              {
                kpi_id: "kpi-persisted-pipeline",
                tenant_id: "tenant-abc",
                metric_key: "pipeline_value",
                metric_name: "Total Open Pipeline Value",
                value: 999,
                target_value: 5000000,
                direction: "higher_is_better",
                freshness_at: "2026-01-15T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 }
        ),
      "/v1/spine/goals": async () => new Response(JSON.stringify({ goals: [] }), { status: 200 }),
    });

    const enricher = new BusinessContextEnricher({ PIPELINE: pipeline });
    const ctx = await enricher.enrich([], makeRequest("tenant-abc", "sales"));

    const pipelineKpi = ctx.kpis.find((k) => k.metric_key === "pipeline_value");
    expect(pipelineKpi?.current_value).toBe(999);
    expect(pipelineKpi?.provenance?.source).toBe("persisted");
  });

  it("D. tenant isolation: tenants do not share factual state", async () => {
    const pipelineA = pipelineBinding({
      "/v1/spine/kpis": async () =>
        new Response(
          JSON.stringify({
            kpis: [
              {
                kpi_id: "kpi-a",
                tenant_id: "tenant-a",
                metric_key: "nrr",
                metric_name: "NRR",
                value: 80,
                target_value: 100,
                freshness_at: "2026-01-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 }
        ),
      "/v1/spine/goals": async () => new Response(JSON.stringify({ goals: [] }), { status: 200 }),
    });

    const pipelineB = pipelineBinding({
      "/v1/spine/kpis": async () => new Response(JSON.stringify({ kpis: [] }), { status: 200 }),
      "/v1/spine/goals": async () => new Response(JSON.stringify({ goals: [] }), { status: 200 }),
    });

    const ctxA = await new BusinessContextEnricher({ PIPELINE: pipelineA }).enrich(
      [],
      makeRequest("tenant-a")
    );
    const ctxB = await new BusinessContextEnricher({ PIPELINE: pipelineB }).enrich(
      [],
      makeRequest("tenant-b")
    );

    const nrrA = ctxA.kpis.find((k) => k.metric_key === "nrr");
    const nrrB = ctxB.kpis.find((k) => k.metric_key === "nrr");

    expect(nrrA?.current_value).toBe(80);
    expect(nrrB?.current_value).toBeNull();
    expect(nrrB?.value_state).toBe("source_required");
  });

  it("E. stable reads: business timestamps do not change between reads", async () => {
    const pipeline = pipelineBinding({
      "/v1/spine/kpis": async () =>
        new Response(
          JSON.stringify({
            kpis: [
              {
                kpi_id: "kpi-stable",
                tenant_id: "tenant-abc",
                metric_key: "nrr",
                metric_name: "NRR",
                value: 96,
                target_value: 110,
                freshness_at: "2026-09-06T00:00:00.000Z",
                updated_at: "2026-09-06T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 }
        ),
      "/v1/spine/goals": async () => new Response(JSON.stringify({ goals: [] }), { status: 200 }),
    });

    const enricher = new BusinessContextEnricher({ PIPELINE: pipeline });
    const first = await enricher.enrich([], makeRequest());
    const second = await enricher.enrich([], makeRequest());

    const kpi1 = first.kpis.find((k) => k.id === "firstclass_kpi-stable");
    const kpi2 = second.kpis.find((k) => k.id === "firstclass_kpi-stable");

    expect(kpi1?.last_measured_at).toBe("2026-09-06T00:00:00.000Z");
    expect(kpi2?.last_measured_at).toBe("2026-09-06T00:00:00.000Z");
    expect(kpi1?.last_measured_at).toBe(kpi2?.last_measured_at);
  });

  it("F. entity-derived pipeline_value uses evidence-backed derivation", async () => {
    const deals = [
      {
        entity_type: "deal",
        amount: 250000,
        stage: "Negotiation",
        metadata: {},
      },
      {
        entity_type: "deal",
        amount: 150000,
        stage: "Closed Won",
        metadata: {},
      },
    ] as any[];

    const enricher = new BusinessContextEnricher({});
    const ctx = await enricher.enrich(deals, makeRequest("tenant-1", "sales"));

    const pipelineKpi = ctx.kpis.find((k) => k.metric_key === "pipeline_value");
    expect(pipelineKpi?.current_value).toBe(400000);
    expect(pipelineKpi?.target_value).toBeNull();
    expect(pipelineKpi?.evaluation_status).toBe("unknown");
    expect(pipelineKpi?.provenance?.source).toBe("derived");
    expect(pipelineKpi?.provenance?.derived_from).toContain("entity:deal");
  });

  it("G. regression: department templates still compose objective/goal/KPI structure", async () => {
    const enricher = new BusinessContextEnricher({});
    const ctx = await enricher.enrich([], makeRequest("tenant-abc", "sales"));

    expect(ctx.objectives.length).toBeGreaterThan(0);
    expect(ctx.goals.length).toBeGreaterThan(0);
    expect(ctx.kpis.length).toBeGreaterThan(0);
    expect(ctx.priorities.length).toBeGreaterThan(0);
  });

  it("surfaces first-class canonical KPI records via env injection (G-19)", async () => {
    const enricher = new BusinessContextEnricher({
      canonicalKpiRecords: [
        {
          kpi_id: "canon-kpi-nrr",
          tenant_id: "tenant-abc",
          metric_name: "Net Revenue Retention",
          metric_key: "nrr",
          value: 118,
          target_value: 115,
          unit: "%",
          trend: "improving",
          direction: "higher_is_better",
          entity_type: "Account",
          last_calculated_at: "2026-02-01T00:00:00.000Z",
        },
      ],
    });
    const ctx = await enricher.enrich([], makeRequest());

    const canonical = ctx.kpis.find((k) => k.id === "canon-kpi-nrr");
    expect(canonical).toBeDefined();
    expect(canonical?.current_value).toBe(118);
    expect(canonical?.provenance?.source).toBe("persisted");
  });
});
