/**
 * SpineWorkspace Intelligence (Consolidated) - Test Suite
 *
 * Tests for health check and route dispatching to
 * think, act, govern, and agents sub-services.
 */

import { describe, it, expect, vi } from "vitest";

// Mock cloudflare:workers for Vitest run in Node.js
vi.mock("cloudflare:workers", () => ({
  DurableObject: class DurableObject {},
  WorkflowEntrypoint: class WorkflowEntrypoint {},
  WorkflowEvent: class WorkflowEvent {},
  WorkflowStep: class WorkflowStep {},
}));

// =============================================================================
// MOCKS — stub out the sub-services this consolidator imports
// =============================================================================

vi.mock("./think/index", () => ({
  default: { fetch: vi.fn(() => new Response("think ok")) },
}));

vi.mock("./act/index", () => ({
  default: { fetch: vi.fn(() => new Response("act ok")) },
}));

vi.mock("./govern/index", () => ({
  default: { fetch: vi.fn(() => new Response("govern ok")) },
}));

vi.mock("./agents/index", () => ({
  default: { fetch: vi.fn(() => new Response("agents ok")) },
}));

import intelligence from "./index";

const ctx: ExecutionContext = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any;
const env = {
  D1: { prepare: vi.fn() },
  FORTRESS_DATABASE_URL: "https://fortress.example.test",
  FORTRESS_DATABASE_AUTH_TOKEN: "fortress-test-token",
} as any;

// =============================================================================
// TESTS
// =============================================================================

describe("Intelligence (Consolidated Worker)", () => {
  it("should return health check with all 5 components", async () => {
    const req = new Request("http://intelligence/health");
    const res = await intelligence.fetch(req, env, ctx);
    const body = (await res.json()) as any;

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.service).toBe("intelligence");
    expect(body.components).toEqual(["think", "act", "govern", "agents", "ai-router"]);
  });

  it("should route /think/* to think service", async () => {
    const { default: thinkWorker } = await import("./think/index");
    const req = new Request("http://intelligence/think/analyze");
    await intelligence.fetch(req, env, ctx);
    expect(thinkWorker.fetch).toHaveBeenCalled();
  });

  it("should route /act/* to act service", async () => {
    const { default: actWorker } = await import("./act/index");
    const req = new Request("http://intelligence/act/execute");
    await intelligence.fetch(req, env, ctx);
    expect(actWorker.fetch).toHaveBeenCalled();
  });

  it("should wire the consolidated runtime bindings into sub-services", async () => {
    const { default: actWorker } = await import("./act/index");
    const req = new Request("http://intelligence/act/execute");

    await intelligence.fetch(req, env, ctx);

    const runtimeEnv = vi.mocked(actWorker.fetch).mock.calls.at(-1)?.[1] as any;
    expect(runtimeEnv.DB).toBe(env.D1);
    expect(runtimeEnv.FORTRESS_DATABASE_URL).toBe(env.FORTRESS_DATABASE_URL);
    expect(runtimeEnv.FORTRESS_DATABASE_AUTH_TOKEN).toBe(env.FORTRESS_DATABASE_AUTH_TOKEN);
    expect(runtimeEnv.THINK.fetch).toBeTypeOf("function");
    expect(runtimeEnv.ACT.fetch).toBeTypeOf("function");
    expect(runtimeEnv.GOVERN.fetch).toBeTypeOf("function");
  });

  it("should route /govern/* to govern service", async () => {
    const { default: governWorker } = await import("./govern/index");
    const req = new Request("http://intelligence/govern/check");
    await intelligence.fetch(req, env, ctx);
    expect(governWorker.fetch).toHaveBeenCalled();
  });

  it("should route /agents/* to agents service", async () => {
    const { default: agentsWorker } = await import("./agents/index");
    const req = new Request("http://intelligence/agents/run");
    await intelligence.fetch(req, env, ctx);
    expect(agentsWorker.fetch).toHaveBeenCalled();
  });
});
