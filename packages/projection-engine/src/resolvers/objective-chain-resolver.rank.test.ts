import { describe, expect, it } from "vitest";

import {
  RANKING_BUDGET,
  classifyRankingOrigin,
  computePriorityRank,
  isTrustedRankingOrigin,
  rankContext,
  type PriorityRankingInput,
} from "./objective-chain-resolver";

const NOW = new Date("2026-08-09T10:00:00.000Z");

function rank(overrides: Partial<PriorityRankingInput> = {}) {
  return rankContext({ now: NOW, ...overrides });
}

describe("08.6 Full Context Ranker", () => {
  it("returns undefined rank when no primary input exists", () => {
    const result = rank();
    expect(result.rank).toBeUndefined();
    expect(result.score).toBe(0);
    expect(computePriorityRank({ now: NOW })).toBeUndefined();
  });

  it("does not fabricate a rank from freshness or evidence alone", () => {
    const result = rank({
      freshnessStatus: "stale",
      evidenceRefs: ["evidence-1"],
      relatedEntityCount: 4,
    });
    expect(result.rank).toBeUndefined();
    expect(result.score).toBe(0);
  });

  it("treats Work.priority as a labeled input, never as the presented rank", () => {
    const result = rank({
      authorizedWork: true,
      workId: "work-renewal-1",
      workPriorityLabel: "high",
      workDueDate: "2026-08-10T00:00:00.000Z",
    });
    expect(result.rank).toBeDefined();
    expect(result.rank).not.toBe("high");
    expect(result.contributions.some((item) => item.key === "work_priority_label")).toBe(true);
    expect(result.contributions.some((item) => item.key === "due_date_urgency")).toBe(true);
    const label = result.contributions.find((item) => item.key === "work_priority_label");
    expect(label?.detail).toBe("high");
    expect(label?.authority).toBe("work");
  });

  it("is Work-root-first: Work dueAt wins over a conflicting entity due date", () => {
    const result = rank({
      authorizedWork: true,
      workId: "work-renewal-1",
      workDueDate: "2026-08-09T00:00:00.000Z",
      entityDueDate: "2026-12-01T00:00:00.000Z",
    });
    const due = result.contributions.find((item) => item.key === "due_date_urgency");
    expect(due?.detail).toBe("overdue");
    expect(due?.authority).toBe("work");
    expect(result.conflicts.some((item) => item.code === "due_date_conflict")).toBe(true);
  });

  it("ignores Work fields when isolation failed (requested but unauthorized)", () => {
    const result = rank({
      requestedWorkId: "work-renewal-1",
      authorizedWork: false,
      workId: "work-renewal-1",
      workPriorityLabel: "critical",
      workDueDate: "2026-08-01T00:00:00.000Z",
    });
    expect(result.missing).toContain("work_root");
    expect(result.rank).toBeUndefined();
    expect(result.contributions).toEqual([]);
  });

  it("still ranks from entity KPI/objective when Work is unresolved", () => {
    const result = rank({
      requestedWorkId: "work-missing",
      authorizedWork: false,
      objectivePriority: "high",
    });
    expect(result.missing).toContain("work_root");
    expect(result.rank).toBeDefined();
    expect(result.contributions.some((item) => item.key === "objective_priority")).toBe(true);
    expect(result.contributions.some((item) => item.key === "work_priority_label")).toBe(false);
  });

  it("ignores workDueDate without authorizedWork and scores entityDueDate instead", () => {
    const asWorkDue = rank({
      workDueDate: "2026-08-01T00:00:00.000Z",
    });
    expect(asWorkDue.rank).toBeUndefined();
    expect(asWorkDue.contributions.some((item) => item.key === "due_date_urgency")).toBe(false);

    const asEntityDue = rank({
      entityDueDate: "2026-08-01T00:00:00.000Z",
    });
    expect(asEntityDue.rank).toBeDefined();
    const due = asEntityDue.contributions.find((item) => item.key === "due_date_urgency");
    expect(due?.detail).toBe("overdue");
    expect(due?.authority).toBe("spine");
  });

  it("combines goals, KPIs, due date, signals, relationships, evidence and freshness", () => {
    const result = rank({
      authorizedWork: true,
      workId: "work-renewal-1",
      workPriorityLabel: "high",
      workDueDate: "2026-08-12T00:00:00.000Z",
      objectivePriority: "critical",
      kpis: [{ healthScore: 40 }],
      signals: [
        {
          signalId: "sig-1",
          type: "renewal_risk",
          severity: "high",
          origin: "pipeline",
          evidenceRefs: ["evidence-1"],
        },
      ],
      relatedEntityCount: 3,
      evidenceRefs: ["evidence-1", "evidence-2"],
      freshnessStatus: "recent",
      configSha: "a".repeat(64),
    });
    expect(result.rank).toBeDefined();
    expect(result.configSha).toBe("a".repeat(64));
    expect(result.workId).toBe("work-renewal-1");
    const keys = result.contributions.map((item) => item.key).sort();
    expect(keys).toEqual(
      [
        "due_date_urgency",
        "evidence_support",
        "freshness_attention",
        "kpi_breach",
        "objective_priority",
        "relationship_proximity",
        "signal_severity",
        "work_priority_label",
      ].sort()
    );
  });

  it("discloses missing and stale signals instead of scoring them", () => {
    const result = rank({
      objectivePriority: "low",
      signals: [
        {
          signalId: "sig-stale",
          type: "churn",
          severity: "critical",
          origin: "pipeline",
          stale: true,
        },
      ],
    });
    expect(result.conflicts.some((item) => item.code === "stale_signal")).toBe(true);
    expect(result.contributions.some((item) => item.key === "signal_severity")).toBe(false);
  });

  it("records conflicting severities for the same signal type and scores the worst", () => {
    const result = rank({
      objectivePriority: "low",
      signals: [
        { signalId: "sig-a", type: "churn", severity: "low", origin: "pipeline" },
        { signalId: "sig-b", type: "churn", severity: "critical", origin: "pipeline" },
      ],
    });
    expect(result.conflicts.some((item) => item.code === "conflicting_signals")).toBe(true);
    const signal = result.contributions.find((item) => item.key === "signal_severity");
    expect(signal?.points).toBe(20);
  });

  it("does not let interpreted signals produce a rank by themselves", () => {
    const result = rank({
      signals: [
        { signalId: "sig-ai", type: "churn", severity: "critical", origin: "ai" },
      ],
    });
    expect(result.rank).toBeUndefined();
    expect(result.missing).toContain("interpreted_signals_only");
  });

  it("classifies missing and fabricated generators as uncertain, never pipeline", () => {
    expect(classifyRankingOrigin(undefined)).toBe("uncertain");
    expect(classifyRankingOrigin("")).toBe("uncertain");
    expect(classifyRankingOrigin("admin")).toBe("uncertain");
    expect(classifyRankingOrigin("system")).toBe("uncertain");
    expect(classifyRankingOrigin("trusted")).toBe("uncertain");
    expect(classifyRankingOrigin({ generated_by: "pipeline" })).toBe("uncertain");
    expect(classifyRankingOrigin("pipeline")).toBe("pipeline");
    expect(classifyRankingOrigin("typescript_intelligence")).toBe("typescript_intelligence");
    expect(classifyRankingOrigin("ai")).toBe("ai");
    expect(isTrustedRankingOrigin("pipeline")).toBe(true);
    expect(isTrustedRankingOrigin("typescript_intelligence")).toBe(true);
    expect(isTrustedRankingOrigin("ai")).toBe(false);
    expect(isTrustedRankingOrigin("uncertain")).toBe(false);
  });

  it("does not let unknown or missing provenance produce a deterministic rank", () => {
    const missing = rank({
      signals: [
        { signalId: "sig-missing", type: "churn", severity: "critical", origin: "uncertain" },
      ],
    });
    expect(missing.rank).toBeUndefined();
    expect(missing.missing).toContain("signal_origin_uncertain");
    expect(missing.contributions.some((item) => item.key === "signal_severity")).toBe(false);
    expect(missing.conflicts.some((item) => item.code === "uncertain_signal_origin")).toBe(true);

    const fabricated = rank({
      signals: [
        { signalId: "sig-fake", type: "churn", severity: "critical", origin: "uncertain" },
      ],
    });
    expect(fabricated.rank).toBeUndefined();
    expect(fabricated.missing).toContain("signal_origin_uncertain");
  });

  it("scores trusted signals and discloses untrusted origins in a mixed set", () => {
    const result = rank({
      signals: [
        { signalId: "sig-pipe", type: "churn", severity: "high", origin: "pipeline" },
        { signalId: "sig-fake", type: "churn", severity: "critical", origin: "uncertain" },
        { signalId: "sig-ai", type: "risk", severity: "critical", origin: "ai" },
      ],
    });
    expect(result.rank).toBeDefined();
    expect(result.missing).toContain("signal_origin_uncertain");
    const severity = result.contributions.find((item) => item.key === "signal_severity");
    expect(severity?.points).toBe(12);
    expect(severity?.evidenceRefs).toContain("signal:sig-pipe");
    expect(severity?.evidenceRefs).not.toContain("signal:sig-fake");
    expect(result.contributions.some((item) => item.key === "interpreted_signals")).toBe(true);
  });

  it("lets typescript_intelligence signals rank as trusted, not as AI", () => {
    const result = rank({
      signals: [
        {
          signalId: "sig-ts",
          type: "churn",
          severity: "high",
          origin: "typescript_intelligence",
        },
      ],
    });
    expect(result.rank).toBeDefined();
    expect(result.contributions.some((item) => item.key === "signal_severity")).toBe(true);
    expect(result.contributions.some((item) => item.key === "interpreted_signals")).toBe(false);
    expect(result.missing).not.toContain("interpreted_signals_only");
    expect(result.missing).not.toContain("signal_origin_uncertain");
  });

  it("caps interpreted signals and preserves Work authority on conflict", () => {
    const withoutAi = rank({
      authorizedWork: true,
      workId: "work-1",
      workPriorityLabel: "low",
      workDueDate: "2026-09-09T00:00:00.000Z",
    });
    const withAi = rank({
      authorizedWork: true,
      workId: "work-1",
      workPriorityLabel: "low",
      workDueDate: "2026-09-09T00:00:00.000Z",
      signals: [
        { signalId: "sig-ai", type: "churn", severity: "critical", origin: "ai" },
        { signalId: "sig-ai-2", type: "risk", severity: "critical", origin: "ai" },
      ],
    });
    const interpreted = withAi.contributions.find((item) => item.key === "interpreted_signals");
    expect(interpreted?.authority).toBe("interpreted");
    expect(interpreted?.points).toBe(RANKING_BUDGET.maxInterpretedPoints);
    expect(withAi.conflicts.some((item) => item.code === "interpreted_signal_conflicts_with_work")).toBe(
      true
    );
    expect(withAi.score - withoutAi.score).toBe(RANKING_BUDGET.maxInterpretedPoints);
    const work = withAi.contributions.find((item) => item.key === "work_priority_label");
    expect(work?.detail).toBe("low");
    expect(work?.authority).toBe("work");
  });

  it("caps graph expansion at the ranking budget", () => {
    const result = rank({
      objectivePriority: "low",
      relatedEntityCount: 80,
      relationshipDepthRequested: 9,
      relationshipDepthApplied: 2,
      evidenceRefs: Array.from({ length: 60 }, (_, index) => `ev-${String(index).padStart(2, "0")}`),
      signals: Array.from({ length: 25 }, (_, index) => ({
        signalId: `sig-${String(index).padStart(2, "0")}`,
        type: "noise",
        severity: "low" as const,
        origin: "pipeline" as const,
      })),
    });
    expect(result.bounded.relatedEntitiesCapped).toBe(true);
    expect(result.bounded.relatedEntitiesConsidered).toBe(RANKING_BUDGET.maxRelatedEntities);
    expect(result.bounded.signalsCapped).toBe(true);
    expect(result.bounded.signalsConsidered).toBe(RANKING_BUDGET.maxSignals);
    expect(result.bounded.evidenceCapped).toBe(true);
    expect(result.bounded.evidenceConsidered).toBe(RANKING_BUDGET.maxEvidenceRefs);
    expect(result.bounded.relationshipDepthCapped).toBe(true);
    expect(result.bounded.relationshipDepthApplied).toBe(2);
  });

  it("is deterministic: identical authorized inputs yield identical ranking JSON", () => {
    const input: PriorityRankingInput = {
      now: NOW,
      authorizedWork: true,
      workId: "work-renewal-1",
      workPriorityLabel: "high",
      workDueDate: "2026-08-10T00:00:00.000Z",
      objectivePriority: "high",
      kpis: [{ currentValue: 40, targetValue: 80 }],
      signals: [
        { signalId: "sig-b", type: "churn", severity: "medium", origin: "pipeline" },
        { signalId: "sig-a", type: "renewal_risk", severity: "high", origin: "pipeline" },
      ],
      relatedEntityCount: 2,
      evidenceRefs: ["evidence-2", "evidence-1"],
      freshnessStatus: "live",
      configSha: "b".repeat(64),
    };
    const first = rankContext(input);
    const second = rankContext(input);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.contributions.map((item) => item.key)).toEqual(
      [...first.contributions.map((item) => item.key)].sort((a, b) => a.localeCompare(b))
    );
  });

  it("keeps computePriorityRank aligned with rankContext.rank for legacy callers", () => {
    const input: PriorityRankingInput = {
      now: NOW,
      objectivePriority: "critical",
      kpis: [{ healthScore: 10 }],
      workDueDate: "2026-08-09T00:00:00.000Z",
    };
    expect(computePriorityRank(input)).toBe(rankContext(input).rank);
    expect(computePriorityRank(input)).toBe(1);
  });
});
