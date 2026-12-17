import { describe, expect, it } from "vitest";

import { deriveBusinessContext, resolveReadSnapshotObjectiveChain } from "./context-plan.js";

// KPI dimensions live under selectionFields.attributes (projection-engine §11.1a).
const attributes = {
  attributes: {
    health_score: 78,
    target_value: 80,
    current_value: 78,
    unit: "score",
    target_date: "2026-12-31",
  },
};

describe("deriveBusinessContext", () => {
  it("returns the KPI-only honest partial (chainComplete:false) when no chain resolves", () => {
    const alignment = deriveBusinessContext(attributes);
    expect(alignment).not.toBeNull();
    expect(alignment?.chainComplete).toBe(false);
    expect(alignment?.source).toBe("projection_engine");
    // No fabricated objective/goal/rank on the honest partial.
    expect(alignment?.objectiveId).toBeUndefined();
    expect(alignment?.objectiveLabel).toBeUndefined();
    expect(alignment?.goalId).toBeUndefined();
    expect(alignment?.goalLabel).toBeUndefined();
    expect(alignment?.priorityRank).toBeUndefined();
    expect(alignment!.kpis.length).toBeGreaterThan(0);
  });

  it("returns null when there are no KPI measures and no resolvable chain", () => {
    expect(deriveBusinessContext({ attributes: {} })).toBeNull();
    expect(deriveBusinessContext({})).toBeNull();
  });

  it("populates objective/goal + priorityRank and flips chainComplete:true when the chain resolves", () => {
    const alignment = deriveBusinessContext(attributes, {
      objectiveId: "obj-a",
      objectiveLabel: "Maintain Customer Retention",
      goalId: "goal-a",
      goalLabel: "Average health score > 80",
      priorityRank: 1,
    });
    expect(alignment).not.toBeNull();
    expect(alignment?.chainComplete).toBe(true);
    expect(alignment?.source).toBe("projection_engine");
    expect(alignment?.objectiveId).toBe("obj-a");
    expect(alignment?.objectiveLabel).toBe("Maintain Customer Retention");
    expect(alignment?.goalId).toBe("goal-a");
    expect(alignment?.goalLabel).toBe("Average health score > 80");
    expect(alignment?.priorityRank).toBe(1);
    // KPI measures are still carried alongside the resolved chain.
    expect(alignment!.kpis.length).toBeGreaterThan(0);
  });

  it("resolves the chain even for an entity that carries no KPI dimensions", () => {
    // Objective/goal anchored (e.g. via first-class KPI records) without any
    // entity-level KPI measure — the chain still completes, kpis is empty.
    const alignment = deriveBusinessContext(
      { attributes: {} },
      {
        objectiveId: "obj-a",
        objectiveLabel: "Maintain Customer Retention",
        goalId: "goal-a",
        goalLabel: "Average health score > 80",
        priorityRank: 1,
      }
    );
    expect(alignment?.chainComplete).toBe(true);
    expect(alignment?.priorityRank).toBe(1);
    expect(alignment?.kpis).toEqual([]);
  });
});

describe("resolveReadSnapshotObjectiveChain", () => {
  it("returns null when the objective chain cannot be completed", () => {
    expect(
      resolveReadSnapshotObjectiveChain(
        { attributes: { health_score: 78 } },
        [],
        new Date("2026-10-02T00:00:00.000Z")
      )
    ).toBeNull();
  });

  it("resolves flattened attributes into a ranked objective chain", () => {
    const chain = resolveReadSnapshotObjectiveChain(
      {
        canonicalType: "Account",
        attributes: {
          health_score: 78,
          objective_id: "obj-a",
          objective_label: "Maintain Customer Retention",
          goal_id: "goal-a",
          goal_label: "Average health score > 80",
          objective_priority: "critical",
        },
      },
      [],
      new Date("2026-10-02T00:00:00.000Z")
    );

    expect(chain).toEqual({
      objectiveId: "obj-a",
      objectiveLabel: "Maintain Customer Retention",
      goalId: "goal-a",
      goalLabel: "Average health score > 80",
      priorityRank: 2,
      objectivePriority: "critical",
    });
  });

  it("scores entity due_date as entityDueDate when no authorized Work root is present", () => {
    const now = new Date("2026-10-02T00:00:00.000Z");
    const fields = {
      canonicalType: "Account",
      attributes: {
        health_score: 78,
        objective_id: "obj-a",
        objective_label: "Maintain Customer Retention",
        goal_id: "goal-a",
        goal_label: "Average health score > 80",
        objective_priority: "critical",
      },
    };

    const withoutDue = resolveReadSnapshotObjectiveChain(fields, [], now);
    const withDue = resolveReadSnapshotObjectiveChain(
      {
        ...fields,
        attributes: {
          ...fields.attributes,
          due_date: "2026-10-01T00:00:00.000Z",
        },
      },
      [],
      now
    );

    expect(withoutDue?.priorityRank).toBe(2);
    // Overdue entity due_date is a primary ranking input even without Work.
    // Passing it as workDueDate would leave rank at 2; entityDueDate raises it to 1.
    expect(withDue?.priorityRank).toBe(1);
  });
});
