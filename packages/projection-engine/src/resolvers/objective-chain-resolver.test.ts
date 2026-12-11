import { describe, expect, it } from "vitest";

import type { BusinessContext } from "../enrichers/business-context-enricher";
import { resolveEntityObjectiveChain } from "./objective-chain-resolver";

// A two-objective business context: one critical (obj-a) and one high (obj-b),
// each with a goal and KPIs tagged by entity_type. Mirrors the shape the
// BusinessContextEnricher produces.
function businessContext(): BusinessContext {
  const now = "2026-09-11T00:00:00.000Z";
  return {
    objectives: [
      {
        id: "obj-b",
        tenant_id: "t1",
        name: "Sustain Team Velocity",
        priority: "high",
        status: "active",
        created_at: now,
        updated_at: now,
      },
      {
        id: "obj-a",
        tenant_id: "t1",
        name: "Maintain Customer Retention",
        priority: "critical",
        status: "active",
        created_at: now,
        updated_at: now,
      },
    ],
    goals: [
      {
        id: "goal-a",
        objective_id: "obj-a",
        tenant_id: "t1",
        name: "Average health score > 80",
        target_value: 80,
        current_value: 78,
        target_date: "2026-12-31",
        status: "at_risk",
        created_at: now,
        updated_at: now,
      },
      {
        id: "goal-b",
        objective_id: "obj-b",
        tenant_id: "t1",
        name: "NPS above 60",
        target_value: 60,
        current_value: 64,
        target_date: "2026-12-31",
        status: "on_track",
        created_at: now,
        updated_at: now,
      },
    ],
    kpis: [
      {
        id: "kpi-health",
        goal_id: "goal-a",
        tenant_id: "t1",
        name: "Average Customer Health Score",
        target_value: 80,
        current_value: 78,
        trend: "up",
        entity_id: "portfolio",
        entity_type: "Account",
        last_measured_at: now,
        created_at: now,
        updated_at: now,
        value_state: "available",
        evaluation_status: "on_track",
      },
      {
        id: "kpi-nps",
        goal_id: "goal-b",
        tenant_id: "t1",
        name: "Net Promoter Score",
        target_value: 60,
        current_value: 64,
        trend: "up",
        entity_id: "portfolio",
        entity_type: "Account",
        last_measured_at: now,
        created_at: now,
        updated_at: now,
        value_state: "available",
        evaluation_status: "on_track",
      },
    ],
    priorities: [],
  };
}

describe("resolveEntityObjectiveChain", () => {
  it("resolves the objective/goal chain from an explicit goal id", () => {
    const chain = resolveEntityObjectiveChain({ goalId: "goal-a" }, businessContext());
    expect(chain).toEqual({
      objectiveId: "obj-a",
      objectiveLabel: "Maintain Customer Retention",
      goalId: "goal-a",
      goalLabel: "Average health score > 80",
      priorityRank: 1,
      matchedKpiIds: ["kpi-health"],
    });
  });

  it("resolves the chain from explicit KPI ids", () => {
    const chain = resolveEntityObjectiveChain({ kpiIds: ["kpi-nps"] }, businessContext());
    expect(chain?.goalId).toBe("goal-b");
    expect(chain?.objectiveId).toBe("obj-b");
    // obj-b is 'high' priority -> rank 2 (obj-a 'critical' is rank 1).
    expect(chain?.priorityRank).toBe(2);
  });

  it("ranks by business priority: critical objective outranks high", () => {
    const critical = resolveEntityObjectiveChain({ goalId: "goal-a" }, businessContext());
    const high = resolveEntityObjectiveChain({ goalId: "goal-b" }, businessContext());
    expect(critical?.priorityRank).toBe(1);
    expect(high?.priorityRank).toBe(2);
    // Rank is deterministic and 1-based; lower number = higher business priority.
    expect((critical?.priorityRank ?? 0) < (high?.priorityRank ?? 0)).toBe(true);
  });

  it("when an entity type matches multiple goals, chooses the highest-priority objective", () => {
    // Both KPIs are entity_type Account; the critical objective (obj-a) wins.
    const chain = resolveEntityObjectiveChain({ entityType: "Account" }, businessContext());
    expect(chain?.objectiveId).toBe("obj-a");
    expect(chain?.priorityRank).toBe(1);
  });

  it("returns null (honest partial) when no objective resolves — never fabricates", () => {
    // Ticket has no KPI in this context, and no explicit anchors.
    expect(resolveEntityObjectiveChain({ entityType: "Ticket" }, businessContext())).toBeNull();
    expect(resolveEntityObjectiveChain({ goalId: "goal-missing" }, businessContext())).toBeNull();
    expect(resolveEntityObjectiveChain({}, businessContext())).toBeNull();
  });

  it("returns null when there is no business context at all", () => {
    expect(resolveEntityObjectiveChain({ entityType: "Account" }, null)).toBeNull();
    expect(resolveEntityObjectiveChain({ entityType: "Account" }, undefined)).toBeNull();
  });
});
