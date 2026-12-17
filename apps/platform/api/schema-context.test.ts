import { afterEach, describe, expect, it, vi } from "vitest";
import { DATA_QUALITY_VERSION } from "../../../packages/contracts/src/data-quality";
import { createPlatformApp } from "./boot";
import * as oneAuth from "./services/one-auth";
import { syntheticExecutionAuthority } from "./test-support/current-authority";

const tenantId = "test-tenant";
const workspaceId = "department-workspace";
const primaryWorkspaceId = "primary-workspace";
const principalId = "test-member";
const scope = { tenantId, workspaceId };
const schemaPath = "/api/v1/onboarding/schema";
const dataQualityPath = "/api/v1/data-quality";

function fixture(role = "owner") {
  vi.spyOn(oneAuth, "resolveOneAuthPrincipal").mockResolvedValue({
    principal: { ...scope, subjectId: principalId, subjectType: "user", profile: "development", profileVerified: true, authenticated: true },
    identity: { ...scope, principalId, credentialExpiresAt: Math.floor(Date.now() / 1000) + 60, issuer: "https://issuer.example", claims: {} },
  });
  const schema = {
    record: {
      tenantId, workspaceId: primaryWorkspaceId, schemaId: "fixture-schema", status: "validated", version: 2,
      schema: { entityTypes: ["account", "deal"], domains: ["sales"], capabilities: [] },
    },
  };
  const evidence = {
    version: DATA_QUALITY_VERSION,
    scope: { ...scope, principalId },
    observedAt: "2026-12-17T10:00:00.000Z",
    totals: { currentEntities: 2, retiredEntities: 0, intakeEvents: 2, evolvedEntities: 1, entitiesWithoutRelationships: 0 },
    latestIntakeAt: null,
  };
  const schemaFetch = vi.fn(async (_request: Request) => Response.json(schema));
  const pipelineFetch = vi.fn(async (_request: Request) => Response.json(evidence));
  const resolveWorkspaceId = vi.fn(async (requestedTenant: string) => requestedTenant === tenantId ? primaryWorkspaceId : null);
  const executionAuthority = syntheticExecutionAuthority([scope], { principalId, role });
  const app = createPlatformApp({
    executionAuthority,
    schemaContext: {
      schema: { schemaAi: { fetch: schemaFetch }, internalToken: "fixture-schema-auth", resolveWorkspaceId },
      pipeline: { pipeline: { fetch: pipelineFetch }, serviceSecret: "fixture-pipeline-auth" },
    },
  });
  return { app, schema, schemaFetch, pipelineFetch, evidence, resolveWorkspaceId, executionAuthority };
}

function bootstrap(body: Record<string, unknown> = { action: "bootstrap" }) {
  return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

afterEach(() => vi.restoreAllMocks());

describe("recovered schema and data-quality Gateway routes", () => {
  it("loads the same organization schema from an authorized secondary workspace", async () => {
    const { app, schema, schemaFetch, resolveWorkspaceId } = fixture("member");
    const response = await app.request(schemaPath);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual(schema);
    expect(resolveWorkspaceId).toHaveBeenCalledExactlyOnceWith(tenantId);
    const upstream = schemaFetch.mock.calls[0][0];
    expect(upstream.url).toBe("https://schema-ai/schema/versions/current");
    expect(upstream.headers.get("x-iw-workspace-id")).toBe(primaryWorkspaceId);
    expect(upstream.headers.get("x-iw-actor-id")).toBe(principalId);
  });

  it("allows explicit owner bootstrap and refuses arbitrary writes or body-selected scope", async () => {
    const { app, schemaFetch } = fixture();
    expect((await app.request(`${schemaPath}?provision=base`)).status).toBe(400);
    expect((await app.request(schemaPath, bootstrap({ action: "propagate" }))).status).toBe(400);
    expect((await app.request(schemaPath, bootstrap({ action: "bootstrap", tenantId: "other" }))).status).toBe(400);
    expect((await app.request(schemaPath, bootstrap())).status).toBe(200);
    expect(schemaFetch).toHaveBeenCalledTimes(1);
    expect(schemaFetch.mock.calls[0][0].url).toBe("https://schema-ai/schema/versions/bootstrap");
  });

  it("denies member bootstrap, mismatched scope headers, and absent membership authority", async () => {
    const { app, schemaFetch } = fixture("member");
    expect((await app.request(schemaPath, bootstrap())).status).toBe(403);
    expect((await app.request(schemaPath, { headers: { "x-tenant-id": "other" } })).status).toBe(403);
    expect((await createPlatformApp().request(schemaPath)).status).toBe(503);
    expect(schemaFetch).not.toHaveBeenCalled();
  });

  it("rejects a schema response from a different workspace and reports unconfigured service", async () => {
    const { app, schema, schemaFetch, executionAuthority } = fixture();
    schemaFetch.mockResolvedValueOnce(Response.json({ record: { ...schema.record, workspaceId: "other" } }));
    expect((await app.request(schemaPath)).status).toBe(502);
    const response = await createPlatformApp({ executionAuthority }).request(schemaPath);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "schema_service_unavailable", retryable: true });
  });

  it("relays scoped Pipeline evidence and rejects stale or foreign scope without manufacturing totals", async () => {
    const { app, pipelineFetch, evidence } = fixture("member");
    expect((await app.request(dataQualityPath, { headers: { "x-expected-workspace-id": "old" } })).status).toBe(409);
    expect(pipelineFetch).not.toHaveBeenCalled();
    const headers = { "x-expected-workspace-id": workspaceId };
    const response = await app.request(dataQualityPath, { headers });
    expect(await response.json()).toEqual(evidence);
    expect(pipelineFetch.mock.calls[0][0].headers.get("x-workspace-id")).toBe(workspaceId);

    pipelineFetch.mockResolvedValueOnce(Response.json({ ...evidence, scope: { ...scope, principalId: "other" } }));
    const invalid = await app.request(dataQualityPath, { headers });
    expect(invalid.status).toBe(503);
    expect(await invalid.json()).toEqual({ error: "data_quality_invalid_evidence" });
  });

  it("reads the requested pipeline run and never forwards a workflow mutation", async () => {
    const { app, pipelineFetch } = fixture("member");
    const runId = `pr_${"a".repeat(64)}`;
    const observedAt = "2026-12-17T10:00:00.000Z";
    const path = `/api/v1/pipeline-console/runs/${runId}`;
    const payload = {
      version: "pipeline-console.v1",
      scope: { ...scope, principalId },
      observedAt,
      workflow: { id: "normalization", revision: 0, enabled: true, pendingIntakeCount: 0, deliveryUnconfirmedCount: 0, updatedAt: null, updatedBy: null },
      runs: [{
        id: runId, traceId: "fixture-trace", source: "fixture", sourceType: "crm", runsAs: null, bindingId: null,
        firstObservedAt: observedAt, lastObservedAt: observedAt, latestStage: "sectorize", latestObservation: "processed",
        checkpointCount: 8, errorCount: 0,
      }],
      steps: [],
      truncated: false,
    };
    const headers = { "x-expected-workspace-id": workspaceId };
    expect((await app.request("/api/v1/pipeline-console/workflow", { method: "PUT", headers })).status).toBe(405);
    expect(pipelineFetch).not.toHaveBeenCalled();
    pipelineFetch.mockResolvedValueOnce(Response.json(payload));
    const response = await app.request(path, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(payload);
    expect(new URL(pipelineFetch.mock.calls[0][0].url).pathname).toBe(`/internal/console/pipelines/runs/${runId}`);
    pipelineFetch.mockResolvedValueOnce(Response.json({ ...payload, runs: [] }));
    expect((await app.request(path, { headers })).status).toBe(503);
  });
});
