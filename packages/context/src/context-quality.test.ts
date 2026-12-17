import { describe, expect, it } from "vitest";

import type { ProjectionLineage, SourceConflict } from "@spineworkspace/projection-contracts";

import {
  evaluateContextQuality,
  type ContextEntityQualityInput,
  type ContextQualityInput,
} from "./context-quality";

const lineage: ProjectionLineage = {
  canonicalId: "acct_1",
  entityType: "Account",
  entityVersion: 2,
  mappingVersionId: "mv_1",
  mappingVersionHash: "hash_1",
  sourceConnector: "salesforce",
  sourceRecordId: "001",
  evidenceRefs: [],
  writtenAt: "2026-11-05T10:00:00.000Z",
  traceId: "trace-1",
};

function entity(
  overrides: Partial<ContextEntityQualityInput> = {}
): ContextEntityQualityInput {
  return {
    canonicalId: "acct_1",
    entityType: "Account",
    mappingVersionId: "mv_1",
    mappingState: "resolved",
    lineage,
    requestedFields: ["name", "industry"],
    availableFields: ["name", "industry"],
    asOf: "2026-11-05T10:00:00.000Z",
    stale: false,
    ...overrides,
  };
}

function conflict(overrides: Partial<SourceConflict> = {}): SourceConflict {
  return {
    conflictId: "cnf_1",
    tenantId: "tenant-a",
    canonicalId: "acct_1",
    entityType: "Account",
    field: "name",
    values: [],
    detectedAt: "2026-11-05T11:00:00.000Z",
    state: "open",
    reason: "2 sources disagree on name",
    traceId: "trace-1",
    ...overrides,
  };
}

function input(overrides: Partial<ContextQualityInput> = {}): ContextQualityInput {
  return {
    tenantId: "tenant-a",
    workspaceId: "ws-1",
    requestedDomains: ["account", "revenue"],
    presentDomains: ["account", "revenue"],
    entities: [entity()],
    metrics: [{ metricId: "arr", available: true, asOf: "2026-11-05T10:00:00.000Z", stale: false }],
    conflicts: [],
    evaluatedAt: "2026-11-05T12:00:00.000Z",
    ...overrides,
  };
}

describe("evaluateContextQuality", () => {
  it("reports complete when every requested facet is present and current", () => {
    const report = evaluateContextQuality(input());
    expect(report.state).toBe("complete");
    expect(report.reasons).toEqual([]);
    expect(report.coverage.ratio).toBe(1);
    expect(report.entities[0].lineage?.entityVersion).toBe(2);
  });

  it("reports unavailable when the bundle carries no evidence", () => {
    const report = evaluateContextQuality(input({ entities: [], metrics: [] }));
    expect(report.state).toBe("unavailable");
    expect(report.reasons).toContain("bundle carries no entity or metric evidence");
  });

  it("reports conflicted ahead of stale and partial", () => {
    const report = evaluateContextQuality(
      input({
        conflicts: [conflict()],
        entities: [entity({ stale: true })],
        presentDomains: ["account"],
      })
    );
    expect(report.state).toBe("conflicted");
    expect(report.conflicts).toHaveLength(1);
  });

  it("reports stale with the as-of stamp of the superseded entity", () => {
    const report = evaluateContextQuality(
      input({ entities: [entity({ stale: true })] })
    );
    expect(report.state).toBe("stale");
    expect(report.staleEntityIds).toEqual(["acct_1"]);
    expect(report.entities[0].asOf).toBe("2026-11-05T10:00:00.000Z");
  });

  it("reports partial with the specific gaps named", () => {
    const report = evaluateContextQuality(
      input({
        presentDomains: ["account"],
        entities: [entity({ availableFields: ["name"] })],
        metrics: [{ metricId: "nrr", available: false, asOf: null, stale: false }],
      })
    );
    expect(report.state).toBe("partial");
    expect(report.coverage.missingDomains).toEqual(["revenue"]);
    expect(report.missingFields).toEqual({ acct_1: ["industry"] });
    expect(report.metrics.unavailable).toEqual(["nrr"]);
    expect(report.reasons.length).toBeGreaterThan(0);
  });

  it("names entities that carry no resolved mapping", () => {
    const report = evaluateContextQuality(
      input({
        entities: [
          entity({ canonicalId: "acct_2", mappingState: "unmapped", mappingVersionId: null }),
        ],
      })
    );
    expect(report.state).toBe("partial");
    expect(report.unmappedEntityIds).toEqual(["acct_2"]);
  });

  it("ignores resolved conflicts", () => {
    const report = evaluateContextQuality(
      input({ conflicts: [conflict({ state: "resolved" })] })
    );
    expect(report.state).toBe("complete");
    expect(report.conflicts).toEqual([]);
  });
});
