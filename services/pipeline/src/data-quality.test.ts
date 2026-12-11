import { describe, expect, it, vi } from "vitest";
import { handleDataQuality, readDataQuality } from "./data-quality";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
const row = {
  currentEntities: 12,
  retiredEntities: 3,
  intakeEvents: 40,
  evolvedEntities: 2,
  entitiesWithoutRelationships: 5,
  latestIntakeAt: "2026-12-08T11:00:00.000Z",
};
function request(headers: Record<string, string> = {}) {
  return new Request("https://pipeline/internal/console/data-quality", {
    headers: { "x-service-secret": "fixture", "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": "member", ...headers },
  });
}
describe("canonical data quality boundary", () => {
  it("requires the private service authority and an exact actor role", async () => {
    const rejected: Record<string, string>[] = [{ "x-service-secret": "wrong" }, { "x-workspace-id": "" }, { "x-actor-role": "guest" }];
    for (const headers of rejected) {
      expect((await handleDataQuality(request(headers), { SERVICE_SECRET: "fixture" })).status).toBe(403);
    }
    expect((await handleDataQuality(request(), { SERVICE_SECRET: "fixture" })).status).toBe(503);
  });
  it("reads every count for the exact tenant and workspace from one scoped query", async () => {
    const sql = vi.fn(async () => [row]);
    const evidence = await readDataQuality(sql, scope);
    expect(evidence.totals).toEqual({
      currentEntities: 12,
      retiredEntities: 3,
      intakeEvents: 40,
      evolvedEntities: 2,
      entitiesWithoutRelationships: 5,
    });
    const values = sql.mock.calls[0].slice(1) as unknown[];
    expect(values).toContain(scope.tenantId);
    expect(values).toContain(scope.workspaceId);
    expect(new Set(values.filter((value) => typeof value === "string" && value.startsWith("tenant-")))).toEqual(
      new Set([scope.tenantId])
    );
    expect(new Set(values.filter((value) => typeof value === "string" && value.startsWith("workspace-")))).toEqual(
      new Set([scope.workspaceId])
    );
  });
  it("refuses an unconfirmed or invalid owner answer instead of reporting zeroes", async () => {
    await expect(readDataQuality(async () => [], scope)).rejects.toThrow("unconfirmed");
    await expect(readDataQuality(async () => [{ ...row, currentEntities: -1 }], scope)).rejects.toThrow("invalid_evidence");
  });
});
