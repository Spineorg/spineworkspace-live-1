import { describe, expect, it, vi } from "vitest";
import type { PipelineConsoleEvidence } from "@spineworkspace/contracts";
import { handlePipelineConsoleGateway } from "./pipeline-console";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "actor-a", membershipRole: "admin", productSessionVerified: true };
const evidence: PipelineConsoleEvidence = { version: "pipeline-console.v1", scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId }, observedAt: "2026-11-10T12:00:00.000Z", workflow: { id: "normalization", revision: 0, enabled: true, pendingIntakeCount: 0, deliveryUnconfirmedCount: 0, updatedAt: null, updatedBy: null }, runs: [], steps: [], truncated: false };
function request(path = "", method = "GET", extra: Record<string, string> = {}) { return new Request(`https://gateway/api/v1/pipeline-console${path}`, { method, headers: { "x-expected-workspace-id": scope.workspaceId, ...extra }, body: method === "PUT" ? JSON.stringify({ revision: 0, enabled: false, requestKey: "fixture" }) : undefined }); }
function fixture(value: unknown = evidence, status = 200) { const fetch = vi.fn(async (_request: Request) => Response.json(value, { status })); return { pipeline: { fetch }, serviceSecret: "fixture-private-service" }; }
describe("Pipeline Console Gateway", () => {
  it("requires a fresh product session and exact workspace before owner access", async () => {
    const deps = fixture();
    expect((await handlePipelineConsoleGateway(request(), { ...scope, productSessionVerified: false }, deps)).status).toBe(401);
    expect((await handlePipelineConsoleGateway(request(), { ...scope, membershipRole: "guest" }, deps)).status).toBe(403);
    expect((await handlePipelineConsoleGateway(request("", "GET", { "x-expected-workspace-id": "foreign" }), scope, deps)).status).toBe(409);
    expect(deps.pipeline.fetch).not.toHaveBeenCalled();
  });
  it("constructs private owner scope and never forwards browser authority claims", async () => {
    const deps = fixture();
    const result = await handlePipelineConsoleGateway(request("", "GET", { "x-service-secret": "untrusted", "x-actor-role": "owner", "x-workspace-id": "foreign" }), scope, deps);
    expect(result.status).toBe(200); expect(result.headers.get("cache-control")).toContain("no-store");
    const forwarded = deps.pipeline.fetch.mock.calls[0][0];
    expect(forwarded.url).toBe("https://pipeline/internal/console/pipelines");
    expect(forwarded.headers.get("x-service-secret")).toBe(deps.serviceSecret);
    expect(forwarded.headers.get("x-workspace-id")).toBe(scope.workspaceId);
    expect(forwarded.headers.get("x-actor-role")).toBe("admin");
  });
  it("rejects foreign or malformed evidence and propagates unavailability without inventing zero runs", async () => {
    for (const deps of [fixture({ ...evidence, scope: { ...evidence.scope, workspaceId: "foreign" } }), fixture({ runs: [] }), fixture({ error: "database unavailable" }, 503)]) {
      const result = await handlePipelineConsoleGateway(request(), scope, deps);
      expect(result.status).toBe(503); expect(await result.json()).not.toHaveProperty("runs");
    }
    const deps = fixture(); deps.pipeline.fetch.mockRejectedValueOnce(new Error("timed out"));
    expect((await handlePipelineConsoleGateway(request(), scope, deps)).status).toBe(503);
  });
  it("requires an exact run detail response, not another run or empty successful data", async () => {
    const result = await handlePipelineConsoleGateway(request(`/runs/pr_${"a".repeat(64)}`), scope, fixture());
    expect(result.status).toBe(503);
  });
  it("restricts workflow writes and returns only a bounded acknowledgement", async () => {
    const deps = fixture({ accepted: true, revision: 1, completed: true, privatePayload: "hidden" });
    expect((await handlePipelineConsoleGateway(request("/workflow", "PUT"), { ...scope, membershipRole: "member" }, deps)).status).toBe(403);
    expect(deps.pipeline.fetch).not.toHaveBeenCalled();
    const result = await handlePipelineConsoleGateway(request("/workflow", "PUT"), scope, deps);
    expect(await result.json()).toEqual({ accepted: true, revision: 1 });
  });
  it("rejects unsupported methods and query injection before forwarding", async () => {
    const deps = fixture();
    expect((await handlePipelineConsoleGateway(request("/runs?tenant_id=foreign"), scope, deps)).status).toBe(404);
    expect((await handlePipelineConsoleGateway(request("", "DELETE"), scope, deps)).status).toBe(405);
    expect(deps.pipeline.fetch).not.toHaveBeenCalled();
  });
});
