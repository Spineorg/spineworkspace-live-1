import { expect, it, vi } from "vitest";
import { readWorkspaceEntity } from "./workspace-entity";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a", role: "member" };
const evidence = { version: "workspace-entity.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.principalId }, observedAt: "2026-11-10T12:00:00Z", requestedRef: "source-a", entity: { id: "canonical-a", label: "Fixture", type: "Account", version: 1, source: "fixture", admittedAt: "2026-11-10T12:00:00Z", evidenceRef: `intake:${"a".repeat(64)}`, data: { name: "Fixture" } } };
it("reads only the exact privately scoped Pipeline owner entity and preserves its provenance", async () => {
  const fetch = vi.fn(async (_request: Request) => Response.json(evidence)); const result = await readWorkspaceEntity({ PIPELINE: { fetch }, SERVICE_SECRET: "fixture" }, scope, "source-a");
  expect(result).toEqual(evidence); const request = fetch.mock.calls[0][0]; expect(new URL(request.url).searchParams.get("entity_ref")).toBe("source-a"); expect(request.headers.get("x-workspace-id")).toBe(scope.workspaceId); expect(request.headers.get("x-actor-id")).toBe(scope.principalId);
});
it("refuses foreign scope, mismatched references and unadmitted or unavailable owner reads", async () => {
  for (const response of [Response.json({ ...evidence, scope: { ...evidence.scope, workspaceId: "other" } }), Response.json({ ...evidence, requestedRef: "other" }), Response.json({}, { status: 404 }), Response.json({}, { status: 503 })]) {
    await expect(readWorkspaceEntity({ SERVICE_SECRET: "fixture", PIPELINE: { fetch: async () => response } }, scope, "source-a")).rejects.toThrow(/workspace_entity/);
  }
});
