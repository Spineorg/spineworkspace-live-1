import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { RuntimePrincipal } from "../../../contracts/marketplace-bindings/runtime-binding.mjs";
import { delegateModelTask, getModelCatalog, getModelRun, listModelRuns } from "../src/models";
import { memoryModelDelegationStore } from "./support/memory-stores";

const providerKeys = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "GOOGLE_API_KEY", "GOOGLE_BASE_URL", "XAI_API_KEY", "XAI_BASE_URL"];
const original = { ...process.env };
const servers = new Set<Server>();
const principal: RuntimePrincipal = { authenticated: true, profileVerified: true, profile: "development", tenantId: "tenant-test", workspaceId: "workspace-test", subjectType: "organization", subjectId: "tenant-test" };
const otherTenant: RuntimePrincipal = { ...principal, tenantId: "tenant-other", subjectId: "tenant-other" };

afterEach(async () => {
  for (const key of providerKeys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
  servers.clear();
});

function clearProviders() {
  for (const key of providerKeys) delete process.env[key];
}

/** An OpenAI-compatible endpoint that answers every chat completion with a fixed response. */
async function providerServer() {
  let calls = 0;
  const server = createServer((request, response) => {
    if (request.url === "/chat/completions" && request.method === "POST") {
      calls += 1;
      request.resume();
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: "Grounded test response" } }], usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 } }));
      });
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  servers.add(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("address_missing");
  return { base: `http://127.0.0.1:${address.port}`, calls: () => calls };
}

describe("models.dev catalog and delegation", () => {
  it("requires both credential and endpoint before declaring a route runnable", () => {
    clearProviders();
    process.env.ANTHROPIC_API_KEY = "test-key";
    let catalog = getModelCatalog("development");
    expect(catalog.route.state).toBe("not_configured");
    expect(catalog.providers.find((provider) => provider.provider === "anthropic")?.state).toBe("endpoint_not_configured");

    process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9999";
    catalog = getModelCatalog("development");
    expect(catalog.route.state).toBe("declared_route");
    expect(catalog.route.selectedModel).toBe("claude-3.7-sonnet");
  });

  it("requires an authorized principal before creating a run", async () => {
    const store = memoryModelDelegationStore();
    const result = await delegateModelTask(null, { agentId: "evidence-review", prompt: "Review this evidence" }, store);
    expect(result.state).toBe("authentication_required");
    expect(result.delegation).toBeUndefined();
    expect(await store.list("tenant-test", "workspace-test")).toEqual([]);
  });

  it("persists an unavailable run when no live provider route is configured", async () => {
    clearProviders();
    const store = memoryModelDelegationStore();
    const result = await delegateModelTask(principal, { agentId: "evidence-review", prompt: "Review this evidence", contextRevision: 3 }, store);
    expect(result.state).toBe("unavailable");
    expect(result.delegation?.simulated).toBe(false);
    expect(result.delegation?.contextRevision).toBe(3);
    expect(result.delegation?.output).toBeNull();
    expect((await getModelRun(principal, store, result.delegation!.id))?.id).toBe(result.delegation!.id);
    expect((await listModelRuns(principal, store)).map((item) => item.id)).toContain(result.delegation!.id);
  });

  it("sends no request, and invents no answer, when the provider has a key but no endpoint", async () => {
    clearProviders();
    const { calls } = await providerServer();
    process.env.OPENAI_API_KEY = "test-only-key";
    const store = memoryModelDelegationStore();
    const result = await delegateModelTask(principal, { agentId: "evidence-review", prompt: "Review this evidence", preferredModel: "gpt-5.2" }, store);
    expect(result.state).toBe("unavailable");
    expect(result.reason).toBe("no_runnable_admitted_provider");
    expect(result.delegation?.output).toBeNull();
    expect(result.delegation?.trace.map((step) => step.stage)).toEqual(["principal_resolved", "route_evaluated", "provider_response"]);
    expect(calls()).toBe(0);
    expect((await getModelRun(principal, store, result.delegation!.id))?.state).toBe("unavailable");
  });

  it("delegates through a real OpenAI-compatible endpoint and persists the response", async () => {
    clearProviders();
    const { base, calls } = await providerServer();
    process.env.OPENAI_API_KEY = "test-only-key";
    process.env.OPENAI_BASE_URL = base;
    const store = memoryModelDelegationStore();
    const result = await delegateModelTask(principal, { agentId: "evidence-review", prompt: "Review this evidence", preferredModel: "gpt-5.2", contextRevision: 7 }, store);
    expect(result.state).toBe("completed");
    expect(calls()).toBe(1);
    expect(result.delegation?.output).toBe("Grounded test response");
    expect(result.delegation?.model).toBe("gpt-5.2");
    expect(result.delegation?.provider).toBe("openai");
    expect(result.delegation?.simulated).toBe(false);
    expect(JSON.stringify(result)).not.toContain("test-only-key");
    const readback = await getModelRun(principal, store, result.delegation!.id);
    expect(readback?.output).toBe("Grounded test response");
    expect(readback?.contextRevision).toBe(7);
  });

  it("keeps runs inside their tenant and workspace", async () => {
    clearProviders();
    const store = memoryModelDelegationStore();
    const result = await delegateModelTask(principal, { agentId: "evidence-review", prompt: "Review this evidence" }, store);
    expect(await getModelRun(otherTenant, store, result.delegation!.id)).toBeNull();
    expect(await listModelRuns(otherTenant, store)).toEqual([]);
    expect(await listModelRuns(null, store)).toEqual([]);
    expect(await getModelRun(null, store, result.delegation!.id)).toBeNull();
  });
});
