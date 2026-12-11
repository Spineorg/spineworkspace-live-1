import { describe, expect, it, vi } from "vitest";
import { parseContextGraphEvidence } from "@spineworkspace/contracts";
import { handleContextGraph, readContextGraph } from "./context-graph";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
const node = { id: "canonical-a", label: "Fixture account", type: "Account", version: 1, source: "fixture", admittedAt: "2026-11-10T12:00:00Z", evidenceRef: `intake:${"a".repeat(64)}` };
const evidence = { version: "context-graph.v1", scope, observedAt: "2026-11-10T12:00:00Z", nodes: [node], edges: [], truncated: false };
function request(headers: Record<string, string> = {}) { return new Request("https://pipeline/internal/console/context-graph", { headers: { "x-service-secret": "fixture", "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": "member", ...headers } }); }
describe("canonical workspace graph boundary", () => {
  it("requires real private service authority and exact workspace membership", async () => {
    const rejectedHeaders: Record<string, string>[] = [{ "x-service-secret": "", "cf-worker": "fake" }, { "x-workspace-id": "" }, { "x-actor-role": "guest" }];
    for (const headers of rejectedHeaders) expect((await handleContextGraph(request(headers), { SERVICE_SECRET: "fixture" })).status).toBe(403);
    expect((await handleContextGraph(request(), { SERVICE_SECRET: "fixture" })).status).toBe(503);
  });
  it("reads a real empty response only after a successful scoped owner query", async () => {
    const sql = vi.fn(async () => [{ nodes: [], edges: [], truncated: false }]);
    expect(await readContextGraph(sql, scope)).toMatchObject({ scope, nodes: [], edges: [] });
    expect(sql.mock.calls[0].slice(1)).toEqual([scope.tenantId, scope.workspaceId, scope.tenantId]);
    await expect(readContextGraph(async () => [], scope)).rejects.toThrow("unconfirmed");
    await expect(readContextGraph(async () => { throw new Error("database unavailable"); }, scope)).rejects.toThrow("database unavailable");
  });
  it("rejects foreign scopes, unadmitted edges, invalid receipt references and oversized graphs", () => {
    expect(parseContextGraphEvidence(evidence, scope)).toEqual(evidence);
    expect(parseContextGraphEvidence(evidence, { ...scope, workspaceId: "other" })).toBeNull();
    expect(parseContextGraphEvidence({ ...evidence, edges: [{ id: "edge", from: node.id, to: "unadmitted", relation: "owns", observedAt: node.admittedAt }] }, scope)).toBeNull();
    expect(parseContextGraphEvidence({ ...evidence, nodes: [{ ...node, evidenceRef: "invented" }] }, scope)).toBeNull();
    expect(parseContextGraphEvidence({ ...evidence, nodes: Array.from({ length: 101 }, (_, index) => ({ ...node, id: `id-${index}` })) }, scope)).toBeNull();
  });
});
