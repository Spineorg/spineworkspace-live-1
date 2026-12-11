import { describe, expect, it } from "vitest";
import {
  buildModelCatalogSnapshot,
  createModelCatalog,
  fetchModelsDevPayload,
  loadModelCatalog,
  parseModelsDevPayload,
} from "./index";

const OBSERVED = "2026-11-05T10:00:00.000Z";

const payload = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    doc: "https://docs.anthropic.com",
    models: {
      "claude-sonnet": {
        id: "claude-sonnet",
        name: "Claude Sonnet",
        family: "claude",
        reasoning: true,
        tool_call: true,
        structured_output: true,
        modalities: { input: ["text", "image"], output: ["text"] },
        limit: { context: 200000, output: 64000 },
        cost: { input: 3, output: 15, cache_read: 0.3 },
      },
      "claude-old": { id: "claude-old", name: "Old", status: "deprecated", limit: { context: 8000 } },
    },
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    env: ["OPENAI_API_KEY"],
    npm: "@ai-sdk/openai",
    models: {
      "shared-model": { id: "shared-model", name: "Shared", limit: { context: 128000 } },
      "free-model": { id: "free-model", cost: { input: 0, output: 0 }, limit: { context: 32000 } },
    },
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    env: ["OPENROUTER_API_KEY"],
    models: {
      "shared-model": { id: "shared-model", name: "Shared via router" },
      "anthropic/claude-sonnet": { id: "anthropic/claude-sonnet", name: "Sonnet via router" },
    },
  },
  broken: "not-a-provider",
};

const snapshotOf = (extra: Parameters<typeof buildModelCatalogSnapshot>[0] = {}) =>
  buildModelCatalogSnapshot({
    modelsDev: { state: "loaded", payload, observedAt: OBSERVED },
    now: () => new Date(OBSERVED),
    ...extra,
  });

describe("parseModelsDevPayload", () => {
  it("parses providers, models, capabilities, limits and pricing without inventing values", () => {
    const { providers, models } = parseModelsDevPayload(payload, OBSERVED);
    expect(providers.map((p) => p.providerId).sort()).toEqual(["anthropic", "openai", "openrouter"]);
    const sonnet = models.find((m) => m.canonicalId === "anthropic/claude-sonnet")!;
    expect(sonnet.capabilities).toEqual(["chat", "tools", "reasoning", "structured_output", "vision"]);
    expect(sonnet.limits).toEqual({ contextWindow: 200000, maxInputTokens: undefined, maxOutputTokens: 64000 });
    expect(sonnet.pricing).toMatchObject({ inputPerMillion: 3, outputPerMillion: 15, currency: "USD" });
    expect(sonnet.availability).toBe("catalogue_only");
    expect(sonnet.provenance).toMatchObject({ source: "models.dev", observedAt: OBSERVED });
  });

  it("keeps missing pricing unknown rather than free, and data handling unknown", () => {
    const { models } = parseModelsDevPayload(payload, OBSERVED);
    const shared = models.find((m) => m.canonicalId === "openai/shared-model")!;
    expect(shared.pricing).toBeUndefined();
    expect(shared.dataHandling).toEqual({ allowedClassifications: [], source: "unknown" });
    const free = createModelCatalog(snapshotOf().snapshot).getModelFacts("openai", "free-model")!;
    expect(free.tierClass).toBe("free");
    expect(createModelCatalog(snapshotOf().snapshot).getModelFacts("openai", "shared-model")!.tierClass).toBe(
      "balanced"
    );
  });

  it("never throws on malformed input", () => {
    expect(parseModelsDevPayload(null, OBSERVED)).toEqual({ providers: [], models: [] });
    expect(parseModelsDevPayload([], OBSERVED).models).toEqual([]);
  });

  it("exposes only env var names and no route, status or credential fields", () => {
    const { providers, models } = parseModelsDevPayload(payload, OBSERVED);
    expect(providers[0].credentialEnvVarNames).toContain("ANTHROPIC_API_KEY");
    for (const key of ["route_id", "status", "authorization_state", "execution_binding_id", "base_url"]) {
      expect(models[0]).not.toHaveProperty(key);
    }
  });
});

describe("fetchModelsDevPayload", () => {
  it("returns unavailable with the real reason on HTTP failure and on network error", async () => {
    const http = await fetchModelsDevPayload({
      fetchImpl: (async () => new Response("no", { status: 503 })) as typeof fetch,
    });
    expect(http).toMatchObject({ state: "unavailable", reason: "models.dev responded 503" });
    const net = await fetchModelsDevPayload({
      fetchImpl: (async () => {
        throw new Error("boom");
      }) as typeof fetch,
    });
    expect(net).toMatchObject({ state: "unavailable" });
    expect((net as { reason: string }).reason).toContain("boom");
  });

  it("flags the snapshot source unavailable instead of fabricating a catalog", async () => {
    const { snapshot } = await loadModelCatalog({
      fetchOptions: {
        fetchImpl: (async () => new Response("", { status: 500 })) as typeof fetch,
        now: () => new Date(OBSERVED),
      },
    });
    expect(snapshot.models).toEqual([]);
    expect(snapshot.sources.find((s) => s.source === "models.dev")).toMatchObject({ state: "unavailable" });
  });
});

describe("lookup API", () => {
  const catalog = createModelCatalog(snapshotOf().snapshot);

  it("looks up models and filters by capability, context, price and lifecycle", () => {
    expect(catalog.getModel("anthropic", "claude-sonnet")?.displayName).toBe("Claude Sonnet");
    expect(catalog.getModelByCanonicalId("OpenAI/shared-model")?.providerId).toBe("openai");
    expect(catalog.findModels({ requiredCapabilities: ["reasoning", "vision"] })).toHaveLength(1);
    expect(catalog.findModels({ providerId: "anthropic" }).map((m) => m.modelId)).toEqual(["claude-sonnet"]);
    expect(catalog.findModels({ providerId: "anthropic", includeDeprecated: true })).toHaveLength(2);
    expect(catalog.findModels({ minContextWindow: 100000 }).length).toBeGreaterThan(0);
    expect(catalog.findModels({ maxInputPricePerMillion: 5 }).map((m) => m.canonicalId)).toEqual([
      "anthropic/claude-sonnet",
      "openai/free-model",
    ]);
  });

  it("only passes a data-classification filter when a policy overlay allows it", () => {
    expect(catalog.findModels({ dataClassification: "internal" })).toEqual([]);
    const governed = createModelCatalog(
      snapshotOf({
        dataPolicy: [
          { providerId: "anthropic", allowedClassifications: ["public", "internal"], policyRevision: "p1" },
          { providerId: "anthropic", modelId: "claude-sonnet", allowedClassifications: ["public"], policyRevision: "p2" },
        ],
      }).snapshot
    );
    expect(governed.findModels({ dataClassification: "internal" })).toEqual([]);
    const sonnet = governed.getModel("anthropic", "claude-sonnet")!;
    expect(governed.permitsDataClassification(sonnet, "public")).toBe(true);
    expect(sonnet.dataHandling).toMatchObject({ source: "policy_overlay", policyRevision: "p2" });
    expect(governed.permitsDataClassification(governed.getModel("anthropic", "claude-old")!, "internal")).toBe(true);
  });
});

describe("resolveReportedModel", () => {
  const catalog = createModelCatalog(snapshotOf().snapshot);

  it("prefers the host family's provider", () => {
    expect(catalog.resolveReportedModel("shared-model", "chatgpt")).toMatchObject({
      state: "matched",
      match: { providerId: "openai", basis: "provider_and_id" },
    });
  });

  it("reports ambiguity instead of picking a provider", () => {
    const result = catalog.resolveReportedModel("shared-model", "cursor");
    expect(result.state).toBe("ambiguous");
    expect(result.state === "ambiguous" && result.candidates.map((c) => c.providerId).sort()).toEqual([
      "openai",
      "openrouter",
    ]);
  });

  it("resolves canonical and provider-prefixed ids, and reports unknown ids", () => {
    expect(catalog.resolveReportedModel("anthropic/claude-sonnet")).toMatchObject({
      state: "matched",
      match: { basis: "canonical_id" },
    });
    expect(catalog.resolveReportedModel("openai/shared-model")).toMatchObject({
      state: "matched",
      match: { providerId: "openai" },
    });
    expect(catalog.resolveReportedModel("totally-new-model")).toEqual({ state: "not_in_catalog" });
  });
});

describe("host models and agents", () => {
  const { snapshot, skippedHostEntries } = snapshotOf({
    host: {
      hosts: [
        {
          hostId: "claude-desktop",
          hostFamily: "claude",
          observedAt: OBSERVED,
          reportId: "r1",
          models: [
            { model_id: "claude-sonnet", observed_at: OBSERVED, is_active_model: true, report_id: "r1" },
            { model_id: "mystery-model", observed_at: OBSERVED, status: "revoked" },
            { model_id: "no-time", observed_at: "nonsense" },
          ],
          objects: [
            {
              object_type: "agent",
              object_key: "agent:claude-desktop:reviewer",
              name: "Reviewer",
              status: "active",
              metadata: { model: "claude-sonnet", description: "Reviews", tools: ["read", { name: "grep" }, "read"] },
            },
            { object_type: "model_profile", object_key: "model_profile:x", metadata: {} },
          ],
        },
        {
          hostId: "no-time-host",
          objects: [{ object_type: "agent", object_key: "agent:no-time-host:a", name: "A" }],
        },
      ],
    },
  });
  const catalog = createModelCatalog(snapshot);

  it("enriches reported models from Models.dev and keeps them catalogue-only", () => {
    const [model] = catalog.listHostModels();
    expect(model).toMatchObject({
      reportedModelId: "claude-sonnet",
      isActiveModel: true,
      availability: "catalogue_only",
      provenance: { source: "host_report", attestationLevel: "self_reported", hostId: "claude-desktop" },
    });
    expect(model.facts?.contextWindow).toBe(200000);
    expect(model).not.toHaveProperty("executable");
  });

  it("hides revoked models by default and does not fabricate facts for unknown models", () => {
    expect(catalog.listHostModels().map((m) => m.reportedModelId)).toEqual(["claude-sonnet"]);
    const all = catalog.listHostModels({ includeRevoked: true });
    const mystery = all.find((m) => m.reportedModelId === "mystery-model")!;
    expect(mystery.status).toBe("revoked");
    expect(mystery.facts).toBeUndefined();
  });

  it("lists agents with declared, unverified model and tools", () => {
    const [agent] = catalog.listHostAgents({ hostId: "claude-desktop" });
    expect(agent).toMatchObject({
      displayName: "Reviewer",
      declaredModelId: "claude-sonnet",
      declaredToolNames: ["read", "grep"],
      availability: "catalogue_only",
    });
    expect(agent.declaredModelMatch?.state).toBe("matched");
  });

  it("skips entries it cannot attribute honestly and reports why", () => {
    expect(skippedHostEntries.map((s) => s.reason)).toEqual(
      expect.arrayContaining([
        "model observation has no valid observed_at",
        "model_profile has no metadata.model_id",
        "host objects require observedAt for provenance",
      ])
    );
    expect(catalog.listHostAgents({ hostId: "no-time-host" })).toEqual([]);
  });
});
