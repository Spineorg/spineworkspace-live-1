import { describe, expect, it } from "vitest";
import {
  assessEvaluationGate,
  buildDedupeKey,
  evaluateKPI,
  nextSignalLifecycle,
} from "./kpi-evaluator.js";
import {
  ACCOUNT_KPI_REQUIREMENTS,
  decideSignalWorkAction,
  type ContextDomainCoverage,
} from "./kpi-requirements.js";

const renewalReq = ACCOUNT_KPI_REQUIREMENTS.find((r) => r.kpiId === "acct.renewal_timing")!;
const usageReq = ACCOUNT_KPI_REQUIREMENTS.find((r) => r.kpiId === "acct.usage_trend")!;

function domain(
  domain_: ContextDomainCoverage["domain"],
  coverage: ContextDomainCoverage["coverage"] = "met",
  quality: ContextDomainCoverage["quality"] = "current"
): ContextDomainCoverage {
  return { domain: domain_, coverage, quality, metBy: [], partiallyMetBy: [] };
}

const NOW = new Date("2026-09-15T00:00:00Z");

describe("assessEvaluationGate — the coverage × quality decision matrix", () => {
  it("met + current → full, signals and work allowed", () => {
    const gate = assessEvaluationGate(
      [domain("commercial", "met"), domain("work", "met")],
      renewalReq
    );
    expect(gate.mayEmitSignal).toBe(true);
    expect(gate.mayCreateWork).toBe("allowed");
    expect(gate.confidenceCap).toBe(1);
  });

  it("met + stale → stale label, no signal under strict policy", () => {
    const gate = assessEvaluationGate(
      [domain("commercial", "met", "stale"), domain("work")],
      renewalReq
    );
    expect(gate.displayLabel).toBe("stale");
    expect(gate.mayEmitSignal).toBe(false); // renewal_timing is freshnessPolicy: strict
    expect(gate.mayCreateWork).toBe("review_only");
  });

  it("restricted → no business-risk signal, context work only", () => {
    const gate = assessEvaluationGate(
      [domain("commercial", "restricted"), domain("work")],
      renewalReq
    );
    expect(gate.mayEmitSignal).toBe(false);
    expect(gate.mayCreateWork).toBe("context_work_only");
    expect(gate.displayLabel).toBe("needs_permission");
  });

  it("unmet → cannot assess, no signal", () => {
    const gate = assessEvaluationGate([domain("commercial", "unmet"), domain("work")], renewalReq);
    expect(gate.mayEmitSignal).toBe(false);
    expect(gate.displayLabel).toBe("cannot_assess");
  });

  it("unresolved → could not confirm, no inference from absence", () => {
    const gate = assessEvaluationGate(
      [domain("commercial", "unresolved"), domain("work")],
      renewalReq
    );
    expect(gate.mayEmitSignal).toBe(false);
    expect(gate.mayCreateWork).toBe("none");
    expect(gate.displayLabel).toBe("unconfirmed");
  });

  it("conflicting → no signal, reconciliation work only", () => {
    const gate = assessEvaluationGate(
      [domain("commercial", "met", "conflicting"), domain("work")],
      renewalReq
    );
    expect(gate.mayEmitSignal).toBe(false);
    expect(gate.displayLabel).toBe("conflicting");
  });
});

describe("evaluateKPI — deterministic signal production", () => {
  const fullCoverage = [domain("commercial", "met"), domain("work", "met")];

  it("emits a signal when renewal is inside the window with no plan", () => {
    const renewalDate = new Date(NOW.getTime() + 31 * 86400000).toISOString();
    const result = evaluateKPI({
      requirement: renewalReq,
      tenantId: "t1",
      entityRef: "account:acme",
      input: {
        inputs: {
          renewal_date: renewalDate,
          contract_value: 120000,
          account_owner: "raj",
          renewal_plan_exists: "false",
        },
        coverage: fullCoverage,
      },
      now: NOW,
      signalId: "sig-1",
    });
    expect(result.signal).not.toBeNull();
    expect(result.signal!.status).toBe("at_risk");
    expect(result.signal!.lifecycle).toBe("detected");
    expect(result.signal!.explanation).toContain("31 days");
    expect(result.signal!.recommendedWork?.templateId).toBe("prepare_renewal_review");
  });

  it("does not emit on unmet coverage even when inputs look alarming", () => {
    const renewalDate = new Date(NOW.getTime() + 10 * 86400000).toISOString();
    const result = evaluateKPI({
      requirement: renewalReq,
      tenantId: "t1",
      entityRef: "account:acme",
      input: {
        inputs: {
          renewal_date: renewalDate,
          contract_value: 120000,
          account_owner: "raj",
        },
        coverage: [domain("commercial", "unmet"), domain("work")],
      },
      now: NOW,
    });
    expect(result.signal).toBeNull();
    expect(result.gate.displayLabel).toBe("cannot_assess");
  });

  it("missing required inputs block signal emission", () => {
    const result = evaluateKPI({
      requirement: renewalReq,
      tenantId: "t1",
      entityRef: "account:acme",
      input: { inputs: {}, coverage: fullCoverage },
      now: NOW,
    });
    expect(result.signal).toBeNull();
    expect(result.missingRequiredInputs).toContain("renewal_date");
  });

  it("dedupe key is stable across re-evaluation — the signal row tracks the condition", () => {
    const a = buildDedupeKey("t1", "account:acme", "acct.renewal_timing", "1.0.0");
    const b = buildDedupeKey("t1", "account:acme", "acct.renewal_timing", "1.0.0");
    const c = buildDedupeKey("t1", "account:acme", "acct.usage_trend", "1.0.0");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("usage decline of 24% crosses the material-change signal policy", () => {
    const result = evaluateKPI({
      requirement: usageReq,
      tenantId: "t1",
      entityRef: "account:acme",
      input: {
        inputs: { usage_history: 76, account_baseline: 100 },
        coverage: [domain("product", "met")],
      },
      now: NOW,
      signalId: "sig-2",
    });
    expect(result.signal).not.toBeNull();
    expect(result.signal!.status).toBe("critical");
    expect(result.signal!.recommendedWork?.templateId).toBe("investigate_adoption_risk");
  });
});

describe("nextSignalLifecycle — evidence resolves signals, clicks don't", () => {
  it("work acknowledgement advances but does not resolve", () => {
    expect(
      nextSignalLifecycle("active", {
        conditionHolds: true,
        evidenceFresh: true,
        sourceValid: true,
        workAcknowledged: true,
      })
    ).toBe("acknowledged");
    expect(
      nextSignalLifecycle("acknowledged", {
        conditionHolds: true,
        evidenceFresh: true,
        sourceValid: true,
        workInProgress: true,
      })
    ).toBe("in_progress");
  });

  it("completing related work while the condition holds keeps the signal active", () => {
    expect(
      nextSignalLifecycle("in_progress", {
        conditionHolds: true,
        evidenceFresh: true,
        sourceValid: true,
      })
    ).toBe("in_progress");
  });

  it("recovered condition resolves; stale evidence expires; bad source invalidates", () => {
    expect(
      nextSignalLifecycle("active", {
        conditionHolds: false,
        evidenceFresh: true,
        sourceValid: true,
      })
    ).toBe("resolved");
    expect(
      nextSignalLifecycle("active", {
        conditionHolds: true,
        evidenceFresh: false,
        sourceValid: true,
      })
    ).toBe("expired");
    expect(
      nextSignalLifecycle("active", {
        conditionHolds: true,
        evidenceFresh: true,
        sourceValid: false,
      })
    ).toBe("invalidated");
  });
});

describe("resolution — evidence closes signals, not clicks", () => {
  it("recovered condition on met+current evidence emits a resolution directive", () => {
    const farOut = new Date(NOW.getTime() + 200 * 86400000).toISOString();
    const result = evaluateKPI({
      requirement: renewalReq,
      tenantId: "t1",
      entityRef: "account:acme",
      input: {
        inputs: {
          renewal_date: farOut,
          contract_value: 120000,
          account_owner: "raj",
          renewal_plan_exists: "true",
        },
        coverage: [domain("commercial", "met"), domain("work", "met")],
      },
      now: NOW,
    });
    expect(result.signal).toBeNull();
    expect(result.resolution?.lifecycle).toBe("resolved");
    expect(result.resolution?.dedupeKey).toBe("t1:account:acme:acct.renewal_timing:1.0.0");
  });

  it("stale evidence showing healthy does NOT resolve — only current evidence closes a signal", () => {
    const farOut = new Date(NOW.getTime() + 200 * 86400000).toISOString();
    const result = evaluateKPI({
      requirement: renewalReq,
      tenantId: "t1",
      entityRef: "account:acme",
      input: {
        inputs: {
          renewal_date: farOut,
          contract_value: 120000,
          account_owner: "raj",
          renewal_plan_exists: "true",
        },
        coverage: [domain("commercial", "met", "stale"), domain("work", "met")],
      },
      now: NOW,
    });
    expect(result.resolution).toBeUndefined();
  });
});

describe("decideSignalWorkAction — signal → Work policy", () => {
  it("new critical signal → create_work, critical priority, owner notified", () => {
    const d = decideSignalWorkAction({
      signalStatus: "critical",
      severity: "critical",
      lifecycle: "active",
      transition: "new",
    });
    expect(d.action).toBe("create_work");
    expect(d.suggestedPriority).toBe("critical");
    expect(d.notifyOwner).toBe(true);
  });

  it("new at-risk signal below creation threshold → propose_work", () => {
    const d = decideSignalWorkAction({
      signalStatus: "at_risk",
      severity: "medium",
      lifecycle: "active",
      transition: "new",
    });
    expect(d.action).toBe("propose_work");
  });

  it("persisting signal with linked Work → update_work, no duplicate", () => {
    const d = decideSignalWorkAction({
      signalStatus: "at_risk",
      severity: "high",
      lifecycle: "in_progress",
      transition: "unchanged",
      hasActiveWorkLink: true,
    });
    expect(d.action).toBe("update_work");
  });

  it("escalated signal with linked Work → escalate_work", () => {
    const d = decideSignalWorkAction({
      signalStatus: "critical",
      severity: "critical",
      lifecycle: "active",
      transition: "escalated",
      hasActiveWorkLink: true,
    });
    expect(d.action).toBe("escalate_work");
    expect(d.suggestedPriority).toBe("critical");
  });

  it("resolved signal with linked Work → review_closure, never auto-close", () => {
    const d = decideSignalWorkAction({
      signalStatus: "healthy",
      severity: "low",
      lifecycle: "resolved",
      transition: "resolved",
      hasActiveWorkLink: true,
    });
    expect(d.action).toBe("review_closure");
  });

  it("expired/invalidated signal keeps Work open with basis refresh", () => {
    for (const lifecycle of ["expired", "invalidated"] as const) {
      const d = decideSignalWorkAction({
        signalStatus: "at_risk",
        severity: "high",
        lifecycle,
        hasActiveWorkLink: true,
      });
      expect(d.action).toBe("flag_basis_refresh");
    }
  });

  it("resolved signal without linked Work → none (no phantom work)", () => {
    const d = decideSignalWorkAction({
      signalStatus: "healthy",
      severity: "low",
      lifecycle: "resolved",
      transition: "resolved",
      hasActiveWorkLink: false,
    });
    expect(d.action).toBe("none");
  });
});
