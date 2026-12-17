import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postContextBundle } from "./context-bundle/route";
import { GET as getAgents } from "./agents/route";
import { GET as getMemory } from "./memory/route";
import { GET as getTriage } from "./triage/route";

describe("apps/agentic-home backend API routes", () => {
  beforeEach(() => {
    vi.stubEnv("IW_GATEWAY_URL", "https://gateway.fixture");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("fails closed with 401 when bearer is absent across all 4 routes", async () => {
    const r1 = await postContextBundle(new Request("https://ai.spineworkspace.com/api/v1/context-bundle", { method: "POST" }));
    const r2 = await getAgents(new Request("https://ai.spineworkspace.com/api/v1/agents"));
    const r3 = await getMemory(new Request("https://ai.spineworkspace.com/api/v1/memory"));
    const r4 = await getTriage(new Request("https://ai.spineworkspace.com/api/v1/triage"));
    expect([r1.status, r2.status, r3.status, r4.status]).toEqual([401, 401, 401, 401]);
  });

  it("forwards context-bundle, agents, separated 3-plane memory, and triage when actor is verified", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/workbench/actor")) {
        return new Response(
          JSON.stringify({ actor_id: "usr-1", tenant_id: "tnt-1", workspace_id: "ws-1", roles: ["tenant-admin"] }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/projections/context-bundle")) {
        return new Response(
          JSON.stringify({ ok: true, bundle: { contractVersion: "2026-11-28.context-bundle.v1", bundleId: "ctxb_1234abcd" } }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/agents")) {
        return new Response(JSON.stringify({ agents: [{ id: "agent-ops", name: "Ops Agent" }] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/capabilities")) {
        return new Response(JSON.stringify({ capabilities: [{ name: "spine.read" }] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/capabilities/assets")) {
        return new Response(JSON.stringify({ activatedBindings: [], catalogSummary: { domainSkills: 42 } }), { status: 200 });
      }
      if (url.endsWith("/api/v1/knowledge")) {
        return new Response(JSON.stringify({ documents: [{ id: "doc-1" }] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/continuity-console")) {
        return new Response(JSON.stringify({ runs: [] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/cognitive/memories")) {
        return new Response(JSON.stringify({ memories: [{ id: "mem-1" }] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/govern/approvals")) {
        return new Response(JSON.stringify({ proposals: [{ id: "prop-1", status: "pending" }] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/pipeline-console")) {
        return new Response(JSON.stringify({ runs: [{ id: "run-1" }] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const headers = { Authorization: "Bearer verified-session", "Content-Type": "application/json" };
    const ctxRes = await postContextBundle(
      new Request("https://ai.spineworkspace.com/api/v1/context-bundle", {
        method: "POST",
        headers,
        body: JSON.stringify({ domain: "platform" }),
      })
    );
    expect(ctxRes.status).toBe(200);
    const ctxBody = (await ctxRes.json()) as { ok: boolean; bundle: { contractVersion: string } };
    expect(ctxBody.bundle.contractVersion).toBe("2026-11-28.context-bundle.v1");

    const agentsRes = await getAgents(new Request("https://ai.spineworkspace.com/api/v1/agents", { headers }));
    const agentsBody = (await agentsRes.json()) as { agents: unknown[]; capabilities: unknown[] };
    expect(agentsBody.agents).toHaveLength(1);
    expect(agentsBody.capabilities).toHaveLength(1);

    const memRes = await getMemory(new Request("https://ai.spineworkspace.com/api/v1/memory", { headers }));
    const memBody = (await memRes.json()) as {
      planes: {
        organization: { state: string; items: unknown[] };
        personal: { state: string };
        agentic: { state: string; items: unknown[] };
      };
    };
    expect(memBody.planes.organization.state).toBe("ok");
    expect(memBody.planes.organization.items).toHaveLength(1);
    expect(memBody.planes.personal.state).toBe("ok");
    expect(memBody.planes.agentic.items).toHaveLength(1);

    const triageRes = await getTriage(new Request("https://ai.spineworkspace.com/api/v1/triage", { headers }));
    const triageBody = (await triageRes.json()) as { pendingProposals: unknown[]; recentRuns: unknown[] };
    expect(triageBody.pendingProposals).toHaveLength(1);
    expect(triageBody.recentRuns).toHaveLength(1);
  });
});
