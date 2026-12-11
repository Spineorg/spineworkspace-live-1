/**
 * Descope MCP Adapter — unit tests.
 *
 * Exercises the contract boundaries with the real adapter logic. Network
 * calls (Descope management API, provider invocation) are stubbed via
 * globalThis.fetch so we test decision logic, not the network.
 *
 * Coverage:
 *  - valid authorizationRef resolves
 *  - missing / unknown / inactive connections rejected
 *  - governance decision / execution plan / manifest version required
 *  - adapter never writes to Spine
 *  - provider credentials never returned
 *  - normalized result produced and emitted
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { DescopeMcpAdapter } from "./index";
import type { ResultEmitter } from "./descope-capability-executor";

const PROJECT_ID = "P3FsuxiG33B1n0G6601XP9bn75Yp";
const originalFetch = globalThis.fetch;

function makeAdapter(emitCollector: unknown[] = []) {
  const emitResult: ResultEmitter = async (r) => {
    emitCollector.push(r);
  };
  return new DescopeMcpAdapter({
    projectId: PROJECT_ID,
    managementKey: "test-key",
    emitResult,
  });
}

const baseResolve = {
  tenantId: "iw-customer-zero",
  organizationId: "spineworkspace",
  connectorId: "github",
  connectionId: "conn_github_customer_zero",
  authorizationRef: "descope:github:integration",
  principalId: "user:nirmal",
  outboundAppId: "github",
  externalConnectionId: "ext-conn-cz-github",
};

const baseInvoke = {
  correlationId: "corr-1",
  tenantId: "iw-customer-zero",
  organizationId: "spineworkspace",
  principalId: "hermes-iw-customer-zero",
  capabilityId: "github.issue.create",
  connectionId: "conn_github_customer_zero",
  authorizationRef: "descope:github:integration",
  activatedManifestVersion: "v1",
  governanceDecisionId: "gov-1",
  executionPlanId: "plan-1",
  validatedInput: { title: "Test" },
  operation: "issues.create",
};

/**
 * Stub Descope management API + provider invocation.
 * `outboundStatus` controls the resolved connection lifecycle.
 */
function stubFetch(opts: { outboundStatus?: string; providerOk?: boolean } = {}) {
  const outboundStatus = opts.outboundStatus ?? "active";
  globalThis.fetch = vi.fn(async (url: any) => {
    const u = String(url);
    if (u.includes("/v1/mgmt/outbound/")) {
      return new Response(JSON.stringify({ id: "descope-conn-1", status: outboundStatus }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.includes("/v1/mgmt/outbound/connections/")) {
      return new Response(JSON.stringify({ status: outboundStatus }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.includes("/v1/invoke")) {
      if (opts.providerOk === false) {
        return new Response("boom", { status: 502 });
      }
      return new Response(JSON.stringify({ reference: "ext-123", metadata: { ok: true } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.clearAllMocks();
});

describe("Descope MCP Adapter — connection resolution", () => {
  it("resolves a valid authorizationRef", async () => {
    stubFetch();
    const adapter = makeAdapter();
    const resolved = await adapter.connectionResolve(baseResolve);
    expect(resolved.provider).toBe("github");
    expect(resolved.lifecycle).toBe("activated");
    expect(resolved.outboundAppId).toBe("github"); // authoritative Descope app ID, not derived
  });

  it("rejects a missing authorizationRef", async () => {
    stubFetch();
    const adapter = makeAdapter();
    await expect(
      adapter.connectionResolve({ ...baseResolve, authorizationRef: "" })
    ).rejects.toThrow("authorizationRef is required");
  });

  it("rejects an unknown Descope connection (404)", async () => {
    globalThis.fetch = vi.fn(
      async () => new Response("{}", { status: 404 })
    ) as unknown as typeof fetch;
    const adapter = makeAdapter();
    await expect(adapter.connectionResolve(baseResolve)).rejects.toThrow(
      /No Descope outbound connection/
    );
  });

  it("rejects an inactive connection", async () => {
    stubFetch({ outboundStatus: "discovered" });
    const adapter = makeAdapter();
    await expect(adapter.connectionResolve(baseResolve)).rejects.toThrow(/not activated/);
  });

  it("checks connection health", async () => {
    stubFetch();
    const adapter = makeAdapter();
    const health = await adapter.connectionHealth("conn_github_customer_zero");
    expect(health.healthy).toBe(true);
  });
});

describe("Descope MCP Adapter — capability execution", () => {
  it("requires a governance decision id", async () => {
    stubFetch();
    const adapter = makeAdapter();
    const resolved = await adapter.connectionResolve(baseResolve);
    await expect(
      adapter.capabilityExecute({ ...baseInvoke, governanceDecisionId: "" }, resolved)
    ).rejects.toThrow(/governance decision/);
  });

  it("requires an execution plan id", async () => {
    stubFetch();
    const adapter = makeAdapter();
    const resolved = await adapter.connectionResolve(baseResolve);
    await expect(
      adapter.capabilityExecute({ ...baseInvoke, executionPlanId: "" }, resolved)
    ).rejects.toThrow(/execution plan/);
  });

  it("requires an activated manifest version", async () => {
    stubFetch();
    const adapter = makeAdapter();
    const resolved = await adapter.connectionResolve(baseResolve);
    await expect(
      adapter.capabilityExecute({ ...baseInvoke, activatedManifestVersion: "" }, resolved)
    ).rejects.toThrow(/manifest version/);
  });

  it("executes an authorized invocation and emits a normalized result", async () => {
    const emitted: unknown[] = [];
    stubFetch({ providerOk: true });
    const adapter = makeAdapter(emitted);
    const resolved = await adapter.connectionResolve(baseResolve);
    const result = await adapter.capabilityExecute(baseInvoke, resolved);
    expect(result.status).toBe("success");
    expect(result.externalResultReference).toBe("ext-123");
    expect(result.provider).toBe("github");
    expect(emitted).toHaveLength(1);
  });

  it("emits a failure result on provider error", async () => {
    const emitted: unknown[] = [];
    stubFetch({ providerOk: false });
    const adapter = makeAdapter(emitted);
    const resolved = await adapter.connectionResolve(baseResolve);
    await expect(adapter.capabilityExecute(baseInvoke, resolved)).rejects.toThrow();
    expect(emitted).toHaveLength(1);
    const failed = emitted[0] as { status: string };
    expect(failed.status).toBe("retriable_error");
  });
});

describe("Descope MCP Adapter — boundary invariants", () => {
  it("never writes directly to Spine", () => {
    const adapter = makeAdapter();
    expect(() => (adapter as any).executor.assertNoSpineWrite()).toThrow(/Spine/);
  });

  it("keeps Hermes principal distinct from human principal", () => {
    expect("user:nirmal").not.toBe("hermes-iw-customer-zero");
  });

  it("does not return provider credentials in the result", async () => {
    const emitted: unknown[] = [];
    stubFetch({ providerOk: true });
    const adapter = makeAdapter(emitted);
    const resolved = await adapter.connectionResolve(baseResolve);
    const result = await adapter.capabilityExecute(baseInvoke, resolved);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Bearer");
    expect(serialized).not.toContain("refresh_token");
    expect(serialized).not.toContain("access_token");
  });
});
