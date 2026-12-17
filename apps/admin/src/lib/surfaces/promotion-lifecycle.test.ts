import { describe, expect, it } from "vitest";
import {
  PROMOTION_FORWARD_PATH,
  PROMOTION_OFF_PATH,
  buildLifecycleReport,
} from "./promotion-lifecycle";

describe("promotion lifecycle", () => {
  it("declares the six forward states and four off-path states in canonical order", () => {
    expect([...PROMOTION_FORWARD_PATH]).toEqual([
      "candidate",
      "triaged",
      "awaiting_evidence",
      "awaiting_review",
      "approved",
      "promoted",
    ]);
    expect([...PROMOTION_OFF_PATH]).toEqual(["rejected", "deferred", "superseded", "revoked"]);
  });

  it("reports every state, including those with no rows, as an explicit zero", () => {
    const report = buildLifecycleReport(new Map());
    expect(report.forward).toHaveLength(6);
    expect(report.offPath).toHaveLength(4);
    expect(report.total).toBe(0);
    expect(report.forward.every((row) => row.count === 0)).toBe(true);
  });

  it("places every counted row in exactly one bucket", () => {
    const report = buildLifecycleReport(
      new Map([
        ["candidate", 3],
        ["awaiting_review", 2],
        ["promoted", 5],
        ["revoked", 1],
        ["mystery", 4],
      ])
    );
    const bucketed =
      report.forward.reduce((sum, row) => sum + row.count, 0) +
      report.offPath.reduce((sum, row) => sum + row.count, 0) +
      report.unrecognised.reduce((sum, row) => sum + row.count, 0);
    expect(bucketed).toBe(report.total);
    expect(report.total).toBe(15);
  });

  it("surfaces a state outside the vocabulary instead of dropping it", () => {
    const report = buildLifecycleReport(new Map([["pending", 2]]));
    expect(report.unrecognised).toEqual([
      expect.objectContaining({ state: "pending", count: 2 }),
    ]);
  });

  it("counts deferred as in flight and promoted, rejected, superseded and revoked as closed", () => {
    const report = buildLifecycleReport(
      new Map([
        ["awaiting_evidence", 1],
        ["deferred", 2],
        ["promoted", 10],
        ["rejected", 3],
        ["superseded", 4],
        ["revoked", 5],
      ])
    );
    expect(report.inFlight).toBe(3);
  });
});
