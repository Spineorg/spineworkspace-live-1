import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registryOwnerFixture } from "../../tenants/src/registry-review.fixtures";
import { handleRegistryConsoleGateway } from "./registry-console";
import type { EffectiveConfigBootState } from "./effective-config-boot";
import type { RegistryConsoleEvidence } from "@spineworkspace/contracts";
const { sql } = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => sql }));
import integrationOwner from "../../integration-management-mcp/src/worker";
const fixtures: ReturnType<typeof registryOwnerFixture>[] = [];
const boot: EffectiveConfigBootState = {
  status: "loaded",
  authority: "compiled",
  bundle: {
    provenance: {
      envConfigSha: "a".repeat(64),
      effectiveConfigSha: "b".repeat(64),
      hostDiscoverySha: "c".repeat(64),
      compilerVersion: "fixture-1",
      environment: "test",
    },
    config: {
      effective: {
        capabilities: [{ id: "repo.read" }],
        agents: [{ id: "declared-agent", credential: "private-compiled-value" }],
      },
      deploymentVars: { PRIVATE: "private-variable-value" },
      layers: ["config/base.yaml"],
    },
  },
};
let bindingStatus = "active",
  badScope = false;
beforeEach(() => {
  bindingStatus = "active";
  badScope = false;
  sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    if (query.includes("FROM platform.semantic_capabilities"))
      return [
        {
          id: "repo.read",
          domain: "crm",
          name: "Read company",
          description: "Fixture",
          input_schema: { private: "private-schema-value" },
          evidence_requirements: [],
          policy_refs: [],
        },
      ];
    if (query.includes("FROM platform.tool_capabilities"))
      return [
        {
          id: "fixture-tool",
          capability_id: "repo.read",
          provider: "github",
          version: "1",
          connection_type: "host",
          operation: "read",
          input_schema: { type: "object" },
          risk_class: "read",
          reversibility: "reversible",
          effect_signature: {
            kind: "crm",
            operation: "read",
            targetType: "company",
          },
          scopes: [],
          enabled: true,
          route: "mcp_pool",
          transport: "mcp",
          source_kind: "host",
          registration_origin: "discovered",
          review_status: "pending",
        },
      ];
    if (query.includes("FROM platform.capability_routes")) {
      expect(values.slice(0, 2)).toEqual(["ops", "ws"]);
      return [
        {
          route_id: "fixture-route",
          capability_id: "repo.read",
          connection_binding_id: "binding",
          tool_or_action_name: "read",
          transport: "mcp",
          risk_class: "read",
          requires_approval: true,
          allowed_roles: ["admin"],
          allowed_task_types: [],
        },
      ];
    }
    if (query.includes("FROM spine.connection_binding")) {
      expect(values.slice(0, 2)).toEqual(["ops", "ws"]);
      return [
        {
          id: "binding",
          tenant_id: "ops",
          workspace_id: badScope ? "foreign" : "ws",
          host: "fixture",
          transport: "mcp",
          authorization_status: bindingStatus,
          granted_scopes: [],
          discovered_at: "2026-01-01T00:00:00Z",
          expires_at: null,
          capability_version: "1",
          health: "healthy",
          policy_refs: [],
        },
      ];
    }
    if (query.includes("FROM platform.host_environment_inventory")) return [];
    throw new Error("Unexpected owner SQL");
  });
});
afterEach(() => {
  fixtures.splice(0).forEach((f) => f.raw.close());
  vi.clearAllMocks();
});
function fixture() {
  const owner = registryOwnerFixture();
  fixtures.push(owner);
  const integrationFetch = vi.fn(async (req: Request) =>
    integrationOwner.fetch(req, {
      DATABASE_URL: "postgres://fixture.invalid/database",
      SERVICE_SECRET: "fixture-service",
    })
  );
  const deps = {
    tenants: { fetch: owner.fetch },
    integrationManagement: { fetch: integrationFetch },
    assertionSecret: owner.secret,
    serviceSecret: "fixture-service",
    boot,
  };
  const run = (body?: unknown, suffix = "", overrides: Partial<typeof owner.scope> = {}) =>
    handleRegistryConsoleGateway(
      new Request(`https://gateway.fixture/api/v1/control-registries${suffix}`, {
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          "x-expected-workspace-id": "ws",
          "x-actor-id": "forged",
          "x-iw-gateway-assertion": "forged",
        },
      }),
      { ...owner.scope, ...overrides },
      deps
    );
  return { ...owner, deps, run, integrationFetch };
}
describe("Registry Gateway → actual registry read owner → SQLite operator audit", () => {
  it("binds the review snapshot to runtime L1 evidence, never a registry availability claim", async () => {
    const f = fixture();
    const response = await f.run();
    expect(response.status).toBe(200);
    const data = (await response.json()) as RegistryConsoleEvidence;
    expect(data.snapshot.checks).toContainEqual(
      expect.objectContaining({
        code: "l1_registry_authority",
        result: "consistent",
      })
    );
    const original = f.deps.integrationManagement.fetch;
    f.deps.integrationManagement.fetch = vi.fn(async (req: Request) =>
      new URL(req.url).pathname.endsWith("/authority")
        ? Response.json({ version: "registry-authority.v1" })
        : original(req));
    expect((await f.run()).status).toBe(503);
  });

  it("bounds oversized and stalled review streams before registry reads or writes", async () => {
    const f = fixture();
    const invoke = (body: BodyInit) =>
      handleRegistryConsoleGateway(
        new Request("https://gateway.fixture/api/v1/control-registries", {
          method: "POST",
          body,
          headers: { "x-expected-workspace-id": "ws" },
          duplex: "half",
        } as RequestInit),
        f.scope,
        f.deps
      );
    expect((await invoke(" ".repeat(16_385))).status).toBe(413);
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    expect((await invoke(new ReadableStream({ cancel }))).status).toBe(400);
    expect(cancel).toHaveBeenCalledOnce();
    expect(f.integrationFetch).not.toHaveBeenCalled();
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM platform_registry_reviews").get()).toEqual({
      n: 0,
    });
  });
  it("reads owner DTOs, validates scoped route relationships, excludes credentials and independently retrieves durable review", async () => {
    const f = fixture(),
      response = await f.run();
    expect(response.status).toBe(200);
    const data = (await response.json()) as RegistryConsoleEvidence;
    expect(data.snapshot.runtime.tools[0].id).toBe("fixture-tool");
    expect(data.snapshot.checks.every((c) => c.result === "consistent")).toBe(true);
    expect(JSON.stringify(data)).not.toMatch(
      /private-compiled-value|private-variable-value|private-schema-value/
    );
    const command = {
      requestKey: crypto.randomUUID(),
      snapshotHash: data.snapshotHash,
      verdict: "reviewed",
      reason: "Exact scoped records inspected",
    };
    const ack = await f.run(command);
    expect(ack.status).toBe(200);
    const saved = (await ack.json()) as { reviewId: string };
    const read = await f.run(undefined, `/reviews/${command.requestKey}`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      records: [{ id: saved.reviewId, snapshotHash: data.snapshotHash }],
    });
    bindingStatus = "revoked";
    expect(await (await f.run(command)).json()).toEqual(saved);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_registry_reviews").get()?.n).toBe(1);
  });
  it("rejects stale snapshot after actual binding changes, shows discrepancy without granting execution", async () => {
    const f = fixture(),
      data = (await (await f.run()).json()) as RegistryConsoleEvidence;
    bindingStatus = "revoked";
    const response = await f.run({
      requestKey: crypto.randomUUID(),
      snapshotHash: data.snapshotHash,
      verdict: "reviewed",
      reason: "Old snapshot",
    });
    expect(response.status).toBe(409);
    const changed = (await (await f.run()).json()) as RegistryConsoleEvidence;
    expect(
      changed.snapshot.checks.some((c) => c.code === "route_binding" && c.result === "attention")
    ).toBe(true);
    expect(changed.snapshot.runtime.routes[0].state).toBe("enabled metadata");
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_registry_reviews").get()?.n).toBe(0);
  });
  it.each(["membership", "operator"])(
    "fails closed before registry calls when %s is revoked",
    async (kind) => {
      const f = fixture();
      f.raw.exec(
        kind === "membership"
          ? "UPDATE tenant_users SET status='revoked'"
          : "UPDATE platform_operators SET status='revoked'"
      );
      expect((await f.run()).status).toBe(403);
      expect(f.integrationFetch).not.toHaveBeenCalled();
    }
  );
  it("rejects observer review and missing verified session", async () => {
    const f = fixture();
    expect((await f.run(undefined, "", { productSessionVerified: false })).status).toBe(401);
    f.raw.exec("UPDATE platform_operators SET role='observer'");
    const data = (await (await f.run()).json()) as RegistryConsoleEvidence;
    expect(
      (
        await f.run({
          requestKey: crypto.randomUUID(),
          snapshotHash: data.snapshotHash,
          verdict: "reviewed",
          reason: "Observe only",
        })
      ).status
    ).toBe(403);
  });
  it("does not expose forged cross-workspace binding or count unavailable sources as empty", async () => {
    const f = fixture();
    badScope = true;
    expect((await f.run()).status).toBe(503);
    badScope = false;
    sql.mockRejectedValue(new Error("private database error"));
    const failed = await f.run();
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain("private database error");
  });
  it("cannot turn a missing compiled source into a reviewable inventory", async () => {
    const f = fixture();
    f.deps.boot = { status: "unconfigured", authority: "legacy" };
    expect((await f.run()).status).toBe(503);
  });
  it("rejects changed idempotency request and forged evidence body", async () => {
    const f = fixture(),
      data = (await (await f.run()).json()) as RegistryConsoleEvidence,
      command = {
        requestKey: crypto.randomUUID(),
        snapshotHash: data.snapshotHash,
        verdict: "reviewed",
        reason: "Exact review",
      };
    expect(
      (
        await f.run({
          ...command,
          evidence: { snapshotHash: data.snapshotHash },
        })
      ).status
    ).toBe(400);
    expect((await f.run(command)).status).toBe(200);
    expect((await f.run({ ...command, reason: "Changed" })).status).toBe(409);
  });
});
