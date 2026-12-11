import { describe, expect, it } from "vitest";
import { DATA_QUALITY_VERSION, parseDataQualityEvidence } from "./data-quality";

const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
const evidence = {
  version: DATA_QUALITY_VERSION,
  scope,
  observedAt: "2026-12-08T12:00:00.000Z",
  totals: {
    currentEntities: 12,
    retiredEntities: 3,
    intakeEvents: 40,
    evolvedEntities: 2,
    entitiesWithoutRelationships: 5,
  },
  latestIntakeAt: "2026-12-08T11:00:00.000Z",
};

describe("data quality contract", () => {
  it("accepts the canonical projection for the exact scope", () => {
    const parsed = parseDataQualityEvidence(evidence, scope);
    expect(parsed?.totals.currentEntities).toBe(12);
    expect(parsed?.latestIntakeAt).toBe("2026-12-08T11:00:00.000Z");
  });
  it("refuses foreign scopes, impossible counts and malformed instants", () => {
    expect(parseDataQualityEvidence(evidence, { ...scope, workspaceId: "other" })).toBeNull();
    expect(parseDataQualityEvidence({ ...evidence, totals: { ...evidence.totals, currentEntities: -1 } }, scope)).toBeNull();
    expect(parseDataQualityEvidence({ ...evidence, totals: { ...evidence.totals, intakeEvents: 1.5 } }, scope)).toBeNull();
    expect(parseDataQualityEvidence({ ...evidence, latestIntakeAt: "recently" }, scope)).toBeNull();
    expect(parseDataQualityEvidence({ ...evidence, version: "data-quality.v0" }, scope)).toBeNull();
    expect(parseDataQualityEvidence(null, scope)).toBeNull();
  });
});
