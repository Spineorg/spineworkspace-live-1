import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLATFORM_RUNTIME_CONTRACT_VERSION } from "@/lib/runtime";
import { GET } from "./route";

beforeEach(() => {
  vi.stubEnv("IW_GATEWAY_URL", "https://gateway.fixture");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Agentic Home /api/v1/platform/runtime", () => {
  it("fails closed with 401 when no bearer is provided", async () => {
    const res = await GET(new Request("https://ai.fixture/api/v1/platform/runtime"));
    expect(res.status).toBe(401);
  });

  it("verifies Gateway actor authority and returns shared platform-runtime contract with sync revision", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/v1/workbench/actor")) {
          return Response.json({
            actor_id: "user-demo",
            tenant_id: "tenant-demo",
            workspace_id: "workspace-demo",
            roles: ["admin"],
          });
        }
        if (url.endsWith("/health")) return Response.json({ status: "ok", commit: "41ce4cf808" });
        if (url.endsWith("/health/ready")) {
          return Response.json({ status: "ready", services: { gateway: { status: "healthy" } } });
        }
        if (url.endsWith("/api/v1/capabilities")) {
          return Response.json({ capabilities: [{ name: "twin.propose" }] });
        }
        if (url.endsWith("/api/v1/govern/approvals")) {
          return Response.json({ proposals: [{ id: "prop-1" }] });
        }
        if (url.endsWith("/api/v1/continuity-console")) {
          return Response.json({ checkpoints: 1 });
        }
        return Response.json({
          version: "spine-marketplace-export.v1",
          publishedAt: "2026-11-25",
          counts: { external: 224, internal: 157, distribution: 10, domainPacks: 13, domainSkills: 42, domainWorkflows: 28 },
        });
      })
    );

    const res = await GET(
      new Request("https://ai.fixture/api/v1/platform/runtime", {
        headers: { authorization: "Bearer test-verified-session" },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, any>;
    expect(body.contractVersion).toBe(PLATFORM_RUNTIME_CONTRACT_VERSION);
    expect(body.surface).toBe("agentic-home");
    expect(body.identity).toMatchObject({
      userId: "user-demo",
      tenantId: "tenant-demo",
      workspaceId: "workspace-demo",
    });
    expect(body.agentic).toMatchObject({
      availableCapabilities: 1,
      pendingProposals: 1,
      domainSkills: 42,
    });
    expect(body.sync.revision).toMatch(/^sync:v1:[0-9a-f]{8}$/);
  });
});
