import { describe, expect, it } from "vitest";

import { assembleAccountContext, type AssembledRecord } from "./account-context-assembly.js";
import { evaluateKPI } from "./kpi-evaluator.js";
import { ACCOUNT_KPI_REQUIREMENTS } from "./kpi-requirements.js";

const NOW = new Date("2026-09-15T12:00:00Z");
const TENANT = "tenant_test";

function account(overrides: Record<string, unknown> = {}): AssembledRecord {
  return {
    id: "acct_1",
    type: "account",
    updated_at: "2026-09-15T10:00:00Z",
    data: {
      renewal_date: "2026-10-16T00:00:00Z",
      contract_value: 120000,
      account_owner: "priya",
      ...overrides,
    },
  };
}

function ticket(overrides: Record<string, unknown> = {}): AssembledRecord {
  return {
    id: "ticket_1",
    type: "ticket",
    status: "open",
    severity: "critical",
    created_at: "2026-09-10T12:00:00Z",
    updated_at: "2026-09-15T08:00:00Z",
    source_tool: "zendesk",
    data: {},
    ...overrides,
  };
}

function invoice(overrides: Record<string, unknown> = {}): AssembledRecord {
  return {
    id: "inv_1",
    type: "invoice",
    status: "overdue",
    updated_at: "2026-09-14T12:00:00Z",
    source_tool: "stripe",
    data: { due_date: "2026-08-15T00:00:00Z", amount_due: 4200 },
    ...overrides,
  };
}

function commitment(overrides: Record<string, unknown> = {}): AssembledRecord {
  return {
    id: "com_1",
    type: "commitment",
    status: "open",
    updated_at: "2026-09-15T06:00:00Z",
    source_tool: "workspace",
    data: { due_date: "2026-09-01T00:00:00Z" },
    ...overrides,
  };
}

const req = (kpiId: string) => ACCOUNT_KPI_REQUIREMENTS.find((r) => r.kpiId === kpiId)!;

describe("assembleAccountContext", () => {
  it("reports all domains unmet when the account record is missing", () => {
    const ctx = assembleAccountContext({ account: null, now: NOW });
    expect(ctx.found).toBe(false);
    expect(ctx.coverage.every((c) => c.coverage === "unmet")).toBe(true);
    expect(ctx.evidenceRefs).toEqual([]);
  });

  it("meets commercial coverage from the account record alone", () => {
    const ctx = assembleAccountContext({ account: account(), now: NOW });
    const commercial = ctx.coverage.find((c) => c.domain === "commercial")!;
    expect(commercial.coverage).toBe("met");
    expect(ctx.inputs.renewal_date).toBe("2026-10-16T00:00:00Z");
    expect(ctx.inputs.contract_value).toBe(120000);
    expect(ctx.inputs.account_owner).toBe("priya");
    // Domains with no related records stay honestly unmet.
    for (const d of ["support", "finance", "work", "product"] as const) {
      expect(ctx.coverage.find((c) => c.domain === d)!.coverage).toBe("unmet");
    }
  });

  it("derives open escalation cases from linked tickets", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: { tickets: [ticket(), ticket({ id: "ticket_2", status: "closed" })] },
      now: NOW,
    });
    const support = ctx.coverage.find((c) => c.domain === "support")!;
    expect(support.coverage).toBe("met");
    expect(support.quality).toBe("current");
    expect(ctx.inputs.open_cases).toBe(1); // only the open one
    expect(ctx.inputs.case_severity).toBe("critical");
    expect(ctx.inputs.case_age).toBe(5); // days since 2026-09-10
  });

  it("reports partial support coverage when severity is unknowable", () => {
    const noSeverity = ticket({ severity: undefined, data: {} });
    delete (noSeverity as any).severity;
    const ctx = assembleAccountContext({
      account: account(),
      related: { tickets: [noSeverity] },
      now: NOW,
    });
    const support = ctx.coverage.find((c) => c.domain === "support")!;
    expect(support.coverage).toBe("partially_met");
    expect(support.missingInputs).toContain("case_severity");
    expect(ctx.inputs.open_cases).toBe(1); // still counts the open case
  });

  it("derives overdue balance and days from linked invoices", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: {
        invoices: [
          invoice(),
          invoice({ id: "inv_2", data: { due_date: "2026-09-01T00:00:00Z", amount_due: 800 } }),
        ],
      },
      now: NOW,
    });
    const finance = ctx.coverage.find((c) => c.domain === "finance")!;
    expect(finance.coverage).toBe("met");
    expect(ctx.inputs.overdue_balance).toBe(5000);
    expect(ctx.inputs.invoice_status).toBe("overdue");
    expect(ctx.inputs.overdue_days).toBe(32);
  });

  it("treats unpaid invoices with a past due date as overdue even without the flag", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: {
        invoices: [
          invoice({ status: "sent", data: { due_date: "2026-08-01T00:00:00Z", amount_due: 100 } }),
        ],
      },
      now: NOW,
    });
    expect(ctx.inputs.overdue_balance).toBe(100);
    expect(ctx.inputs.overdue_days).toBe(46);
  });

  it("derives overdue commitment counts from linked commitments", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: {
        commitments: [commitment(), commitment({ id: "com_2", status: "fulfilled" })],
      },
      now: NOW,
    });
    const work = ctx.coverage.find((c) => c.domain === "work")!;
    expect(work.coverage).toBe("met");
    expect(ctx.inputs.commitments).toBe(1);
    expect(ctx.inputs.commitment_status).toBe("overdue");
  });

  it("uses a renewal record's date when the account lacks one", () => {
    const acct = account();
    delete (acct.data as Record<string, unknown>).renewal_date;
    const ctx = assembleAccountContext({
      account: acct,
      related: {
        renewals: [
          {
            id: "ren_1",
            type: "renewal",
            updated_at: "2026-09-15T09:00:00Z",
            data: { renewal_date: "2026-11-01T00:00:00Z" },
          },
        ],
      },
      now: NOW,
    });
    expect(ctx.inputs.renewal_date).toBe("2026-11-01T00:00:00Z");
  });

  it("marks a domain stale when its contributing records exceed maxAge", () => {
    const staleTicket = ticket({
      updated_at: "2026-08-01T00:00:00Z",
      created_at: "2026-07-01T00:00:00Z",
    });
    const ctx = assembleAccountContext({
      account: account(),
      related: { tickets: [staleTicket] },
      now: NOW,
    });
    const support = ctx.coverage.find((c) => c.domain === "support")!;
    expect(support.coverage).toBe("met");
    expect(support.quality).toBe("stale"); // strictest support maxAge is 24h
  });

  it("reports unresolved coverage for domains whose fetch failed", () => {
    const ctx = assembleAccountContext({
      account: account(),
      failedDomains: ["support"],
      now: NOW,
    });
    const support = ctx.coverage.find((c) => c.domain === "support")!;
    expect(support.coverage).toBe("unresolved");
  });

  it("supplies product inputs from usage metric records", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: {
        usageMetrics: [
          {
            id: "m_1",
            type: "ops_metric",
            updated_at: "2026-09-15T07:00:00Z",
            data: { value: 340, baseline: 500 },
          },
        ],
      },
      now: NOW,
    });
    const product = ctx.coverage.find((c) => c.domain === "product")!;
    expect(product.coverage).toBe("met");
    expect(ctx.inputs.usage_history).toBe(340);
    expect(ctx.inputs.account_baseline).toBe(500);
  });

  it("lists contributing record ids as evidence refs", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: { tickets: [ticket()] },
      now: NOW,
    });
    expect(ctx.evidenceRefs).toContain("acct_1");
    expect(ctx.evidenceRefs).toContain("ticket_1");
  });
});

describe("assembleAccountContext → evaluateKPI integration", () => {
  it("emits a critical escalation signal from real related records", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: { tickets: [ticket()] },
      now: NOW,
    });
    const result = evaluateKPI({
      requirement: req("acct.escalation_exposure"),
      tenantId: TENANT,
      entityRef: "account:acct_1",
      input: {
        inputs: ctx.inputs,
        coverage: ctx.coverage,
        evidenceRefs: ctx.evidenceRefs,
        sourceFreshness: ctx.sourceFreshness,
      },
      now: NOW,
    });
    expect(result.gate.mayEmitSignal).toBe(true);
    expect(result.signal).not.toBeNull();
    expect(result.signal!.status).toBe("critical");
    expect(result.signal!.severity).toBe("critical");
    expect(result.signal!.observedValue).toBe(1);
  });

  it("emits an at-risk payment signal on overdue invoices", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: { invoices: [invoice()] },
      now: NOW,
    });
    const result = evaluateKPI({
      requirement: req("acct.payment_risk"),
      tenantId: TENANT,
      entityRef: "account:acct_1",
      input: {
        inputs: ctx.inputs,
        coverage: ctx.coverage,
        evidenceRefs: ctx.evidenceRefs,
        sourceFreshness: ctx.sourceFreshness,
      },
      now: NOW,
    });
    expect(result.signal).not.toBeNull();
    expect(result.signal!.status).toBe("critical"); // overdue_days 31 >= 30 → breached
    expect(result.signal!.observedValue).toBe(4200);
  });

  it("produces a resolution directive when related records show recovery", () => {
    const ctx = assembleAccountContext({
      account: account(),
      related: { tickets: [ticket({ status: "closed" })] },
      now: NOW,
    });
    const result = evaluateKPI({
      requirement: req("acct.escalation_exposure"),
      tenantId: TENANT,
      entityRef: "account:acct_1",
      input: {
        inputs: ctx.inputs,
        coverage: ctx.coverage,
        evidenceRefs: ctx.evidenceRefs,
        sourceFreshness: ctx.sourceFreshness,
      },
      now: NOW,
    });
    expect(result.signal).toBeNull();
    expect(result.resolution?.lifecycle).toBe("resolved");
  });

  it("never emits on missing domains — coverage gates the signal", () => {
    const ctx = assembleAccountContext({ account: account(), now: NOW });
    const result = evaluateKPI({
      requirement: req("acct.escalation_exposure"),
      tenantId: TENANT,
      entityRef: "account:acct_1",
      input: {
        inputs: ctx.inputs,
        coverage: ctx.coverage,
        evidenceRefs: ctx.evidenceRefs,
        sourceFreshness: ctx.sourceFreshness,
      },
      now: NOW,
    });
    expect(result.gate.mayEmitSignal).toBe(false);
    expect(result.signal).toBeNull();
  });
});
