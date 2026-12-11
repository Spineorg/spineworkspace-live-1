import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";
import type { EvidenceAnchor, IntelligenceActor, IntelligenceRunRecord } from "./contract";
import { InMemoryRunLedger } from "./ledger";

const generateMock = vi.fn();

vi.mock("../tenant-model-gateway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../tenant-model-gateway")>();
  return {
    ...actual,
    createTenantModelGateway: () => ({ generate: generateMock }),
  };
});

const { runIntelligence } = await import("./executor");

const actor: IntelligenceActor = {
  principalId: "user-1",
  tenantId: "tenant-1",
  profile: "member",
  roles: ["member"],
  via: "session",
};

const anchors: EvidenceAnchor[] = [
  {
    id: "e1",
    label: "Renewal risk note",
    text: "The account has 2 open escalations and renewal is in 45 days.",
    source: "crm",
    observedAt: "2026-11-01T00:00:00.000Z",
  },
];

function route(overrides: Partial<ModelRoute> = {}): ModelRoute {
  return {
    route_id: "route:openai:gpt-test",
    model_id: "gpt-test",
    provider_id: "openai",
    driver_type: "openai",
    source_kind: "tenant_provider",
    execution_mode: "direct_inference",
    execution_transport: "ai_sdk",
    execution_binding_id: "binding:openai",
    tenant_id: actor.tenantId,
    connection_id: "openai",
    actor_id: actor.principalId,
    host_adapter: "ai_sdk:openai",
    capabilities: ["chat", "structured_output"],
    tier_class: "balanced",
    context_window: 128_000,
    observed_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 600_000).toISOString(),
    discovered_via: "provider_catalog",
    attestation_level: "server_verified",
    authorization_state: "authorized",
    health_status: "healthy",
    status: "ready",
    ...overrides,
  };
}

function deps(overrides: Partial<Parameters<typeof runIntelligence>[0]> = {}) {
  return {
    actor,
    ledger: new InMemoryRunLedger(),
    loadRoutes: async () => ({ ok: true, routes: [route()], catalogSource: "models.dev" }),
    resolveCredential: () => ({ apiKey: "test-key" }),
    env: {},
    ...overrides,
  };
}

function answer(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    status: "answered",
    answer: "Two escalations are open and renewal is in 45 days.",
    claims: [{ text: "Two escalations are open.", evidenceIds: ["e1"] }],
    uncertainty: "",
    proposals: [],
    ...overrides,
  });
}

beforeEach(() => {
  generateMock.mockReset();
});

describe("runIntelligence — denial and blocked paths", () => {
  it("refuses to run without evidence and never calls a provider", async () => {
    const result = await runIntelligence(deps(), { question: "What is the renewal risk?" });

    expect(result.blocked?.reason).toBe("no_context");
    expect(result.record.outcome).toBe("blocked");
    expect(result.record.result).toBeUndefined();
    expect(generateMock).not.toHaveBeenCalled();
  });

  it("records activation_required when no route is connected, without calling a provider", async () => {
    const result = await runIntelligence(
      deps({
        loadRoutes: async () => ({
          ok: false,
          routes: [],
          reason: "activation_required",
          message: "No model provider is connected for this tenant.",
        }),
      }),
      { question: "What is the renewal risk?", anchors }
    );

    expect(result.blocked?.reason).toBe("activation_required");
    expect(result.record.blockedReason).toBe("activation_required");
    expect(result.record.route).toBeUndefined();
    expect(generateMock).not.toHaveBeenCalled();
  });

  it("denies a guest profile before any route resolution", async () => {
    const loadRoutes = vi.fn(async () => ({ ok: true, routes: [route()] }));
    const result = await runIntelligence(
      deps({ actor: { ...actor, profile: "guest" }, loadRoutes }),
      { question: "What is the renewal risk?", anchors }
    );

    expect(result.blocked?.reason).toBe("authorization_denied");
    expect(loadRoutes).not.toHaveBeenCalled();
    expect(generateMock).not.toHaveBeenCalled();
  });

  it("rejects a route that belongs to another tenant", async () => {
    const result = await runIntelligence(
      deps({
        loadRoutes: async () => ({
          ok: true,
          routes: [route({ tenant_id: "tenant-2" })],
        }),
      }),
      { question: "What is the renewal risk?", anchors }
    );

    expect(result.record.outcome).toBe("blocked");
    expect(generateMock).not.toHaveBeenCalled();
  });
});

describe("runIntelligence — output validation", () => {
  it("rejects a non-JSON reply as output_invalid and stores no result", async () => {
    generateMock.mockResolvedValue({ content: "Sure! Here is a summary.", model: "gpt-test", provider: "openai" });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.blocked?.reason).toBe("output_invalid");
    expect(result.record.result).toBeUndefined();
    expect(result.record.attempts[0]?.error?.reason).toBe("output_invalid");
  });

  it("rejects a reply that cites evidence it was never given", async () => {
    generateMock.mockResolvedValue({
      content: answer({ claims: [{ text: "Churn risk is high.", evidenceIds: ["e9"] }] }),
      model: "gpt-test",
      provider: "openai",
    });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.blocked?.reason).toBe("unsupported_citation");
    expect(result.record.result).toBeUndefined();
  });

  it("rejects a claim that states a number absent from the evidence it cites", async () => {
    generateMock.mockResolvedValue({
      content: answer({ claims: [{ text: "There are 7 open escalations.", evidenceIds: ["e1"] }] }),
      model: "gpt-test",
      provider: "openai",
    });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.blocked?.reason).toBe("unsupported_citation");
  });

  it("records provider_error truthfully when the provider call throws", async () => {
    generateMock.mockRejectedValue(new Error("upstream 503"));

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.blocked?.reason).toBe("provider_error");
    expect(result.record.message).toContain("upstream 503");
    expect(result.record.result).toBeUndefined();
  });
});

describe("runIntelligence — accepted answer", () => {
  it("returns a grounded answer with route, context and attempt provenance", async () => {
    generateMock.mockResolvedValue({
      content: answer(),
      model: "gpt-test",
      provider: "openai",
      usage: { inputTokens: 120, outputTokens: 40 },
    });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.blocked).toBeUndefined();
    expect(result.record.outcome).toBe("answered");
    expect(result.record.state).toBe("completed");
    expect(result.record.result?.answer).toContain("Two escalations");
    expect(result.record.route?.routeId).toBe("route:openai:gpt-test");
    expect(result.record.route?.catalogSource).toBe("models.dev");
    expect(result.record.contextVersion).toMatch(/^[0-9a-f]{8}$/);
    expect(result.record.anchorIds).toEqual(["e1"]);
    expect(result.record.attempts[0]?.usage).toEqual({ inputTokens: 120, outputTokens: 40 });
    expect(result.record.promptVersion).toBeTruthy();
    expect(result.record.policyVersion).toBeTruthy();
  });

  it("reports usage as unknown when the provider reports none", async () => {
    generateMock.mockResolvedValue({ content: answer(), model: "gpt-test", provider: "openai" });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.record.attempts[0]?.usage).toBe("unknown");
  });

  it("queues write proposals for approval and rejects destructive ones", async () => {
    generateMock.mockResolvedValue({
      content: answer({
        proposals: [
          { summary: "Draft a renewal note", capability: "crm.note.create", effect: "write" },
          { summary: "Delete the account", capability: "crm.account.delete", effect: "destructive" },
          { summary: "Read the contract", capability: "crm.contract.read", effect: "read" },
        ],
      }),
      model: "gpt-test",
      provider: "openai",
    });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.record.proposals.map((entry) => entry.disposition)).toEqual([
      "queued_for_approval",
      "rejected_destructive",
      "read_only_suggestion",
    ]);
  });

  it("marks the record ephemeral when the ledger is process-scoped", async () => {
    generateMock.mockResolvedValue({ content: answer(), model: "gpt-test", provider: "openai" });

    const result = await runIntelligence(deps(), { question: "What is the renewal risk?", anchors });

    expect(result.record.persistence).toBe("ephemeral");
  });

  it("paginates the caller's records after isolating tenant, principal, and workspace", async () => {
    const ledger = new InMemoryRunLedger();
    const result = await runIntelligence(deps({ ledger }), { question: "What is the renewal risk?" });
    const first = { ...result.record, createdAt: "2099-01-01T00:00:00.000Z", runId: "00000000-0000-4000-8000-000000000002" };
    const second = { ...first, runId: "00000000-0000-4000-8000-000000000001" };
    const foreign = { ...first, runId: "00000000-0000-4000-8000-000000000003", principalId: "other-user" };
    await ledger.save(first);
    await ledger.save(second);
    await ledger.save(foreign);
    await ledger.save({ ...foreign, runId: "00000000-0000-4000-8000-000000000004", principalId: actor.principalId, workspaceId: "other-workspace" });

    expect((await ledger.list(actor, 1)).map((run) => run.runId)).toEqual([first.runId]);
    expect((await ledger.list(actor, 1, first.runId)).map((run) => run.runId)).toEqual([second.runId]);
    expect(await ledger.list(actor, 1, foreign.runId)).toEqual([]);
    await expect(ledger.save({ ...first, principalId: "other-user" })).rejects.toThrow();
    expect((await ledger.get(actor, first.runId))?.principalId).toBe(actor.principalId);
  });

  it("stores UUID work references so a run can be read back by its owner", async () => {
    generateMock.mockResolvedValue({ content: answer(), model: "gpt-test", provider: "openai" });
    const ledger = new InMemoryRunLedger();

    const result = await runIntelligence(deps({ ledger }), {
      question: "What is the renewal risk?",
      anchors,
    });

    const stored: IntelligenceRunRecord | null = await ledger.get(actor, result.record.runId);
    expect(stored?.runId).toBe(result.record.runId);
    expect(stored?.workId).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
    expect(await ledger.get({ ...actor, tenantId: "tenant-2" }, result.record.runId)).toBeNull();
    expect(await ledger.get({ ...actor, principalId: "different-user" }, result.record.runId)).toBeNull();
    expect(await ledger.get({ ...actor, workspaceId: "different-workspace" }, result.record.runId)).toBeNull();
  });
});
