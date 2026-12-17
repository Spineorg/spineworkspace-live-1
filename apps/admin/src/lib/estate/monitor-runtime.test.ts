import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAdminMonitorRuntimeSnapshot,
  PLATFORM_RUNTIME_CONTRACT_VERSION,
  SPINE_MARKETPLACE_REPO_URL,
} from "./monitor-runtime";

beforeEach(() => {
  vi.stubEnv("IW_GATEWAY_URL", "https://gateway.fixture");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Admin & Monitor runtime snapshot", () => {
  it("aggregates Gateway readiness, compiled config health, and spine-marketplace counts with deterministic sync.revision", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target.endsWith("/health/ready")) {
        return Response.json({
          status: "ready",
          services: [
            { name: "gateway", healthy: true, latency_ms: 8 },
            { name: "schema-ai", healthy: true, latency_ms: 14 },
          ],
        });
      }
      if (target.endsWith("/api/v1/platform/effective-config/health")) {
        return Response.json({
          status: "ok",
          authority: "compiled-config",
          environment: "production",
          envConfigSha: "sha256-abc123",
        });
      }
      return Response.json({
        version: "spine-marketplace-export.v1",
        publishedAt: "2026-11-25",
        counts: {
          external: 224,
          internal: 157,
          distribution: 10,
          domainPacks: 13,
          domainSkills: 42,
          domainWorkflows: 28,
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const snapshot = await buildAdminMonitorRuntimeSnapshot(fetchMock as unknown as typeof fetch);
    expect(snapshot.contractVersion).toBe(PLATFORM_RUNTIME_CONTRACT_VERSION);
    expect(snapshot.surface).toBe("admin-monitor");
    expect(snapshot.status).toBe("connected");
    expect(snapshot.gateway.readyServices).toBe(2);
    expect(snapshot.configHealth.envConfigSha).toBe("sha256-abc123");
    expect(snapshot.marketplace).toMatchObject({
      sourceRepo: SPINE_MARKETPLACE_REPO_URL,
      syncStatus: "synchronized",
      counts: { external: 224, internal: 157, domainSkills: 42, domainWorkflows: 28 },
    });
    expect(snapshot.sync.revision).toMatch(/^sync:v1:[0-9a-f]{8}$/);
  });

  it("reports honest not-configured state when IW_GATEWAY_URL is unbound", async () => {
    vi.stubEnv("IW_GATEWAY_URL", "");
    const fetchMock = vi.fn(async () => new Response(null, { status: 503 }));
    const snapshot = await buildAdminMonitorRuntimeSnapshot(fetchMock as unknown as typeof fetch);
    expect(snapshot.status).toBe("degraded");
    expect(snapshot.gateway.configured).toBe(false);
    expect(snapshot.provenance.gateway).toBe("not-configured");
  });
});
