import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildApp, CAPABILITIES } from "./index";
import { assertTransition, canTransition } from "./types";
import type { Env } from "./types";

function mockD1() {
  const rows: any[] = [];
  return {
    _rows: rows,
    prepare(_q: string) {
      return {
        bind(..._args: any[]) {
          return {
            run: async () => {
              // Minimal ON CONFLICT upsert emulation for tests.
              const bound = (_args as any[]).map((a) => a ?? null);
              const idx = rows.findIndex((r) => r.id === bound[0]);
              const record = {
                id: bound[0],
                service: bound[1],
                environment: bound[2],
                version: bound[3],
                git_commit: bound[4],
                status: bound[5],
                deployed_by: bound[6],
                provider: bound[7],
                rollback_available: bound[8],
                rollback_version: bound[9],
                health: bound[10],
                provider_deployment_id: bound[11],
                error: bound[12],
                created_at: bound[13],
                updated_at: bound[14],
              };
              if (idx >= 0) rows[idx] = record;
              else rows.push(record);
              return { success: true };
            },
            first: async () => rows.find((r) => r.id === _args[0]) ?? null,
            all: async () => ({ results: rows }),
          };
        },
      };
    },
  };
}

function jsonFetcher(
  routes: Array<{ match: (url: string, init?: RequestInit) => boolean; respond: () => any }>
) {
  return {
    fetch: async (url: string | Request, init?: RequestInit) => {
      const u = typeof url === "string" ? url : url.url;
      const route = routes.find((r) => r.match(u, init));
      const body = route ? route.respond() : { error: "unrouted" };
      return new Response(JSON.stringify(body), {
        status: route ? 200 : 500,
        headers: { "Content-Type": "application/json" },
      });
    },
  } as unknown as Fetcher;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: mockD1() as unknown as D1Database,
    SPINE: jsonFetcher([
      {
        match: (u) => u.includes("/api/entities"),
        respond: () => ({ success: true, result: { id: "ent_1" } }),
      },
      { match: (u) => u.includes("/api/timeline"), respond: () => ({ success: true }) },
    ]),
    GOVERN: jsonFetcher([
      {
        match: (u) => u.includes("/api/v1/decide"),
        respond: () => ({ outcome: "allowed", reason: "test" }),
      },
    ]),
    CLOUDFLARE_API_TOKEN: "test-token",
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    PLATFORM_TENANT_ID: "iw-platform-operator",
    ...overrides,
  } as Env;
}

const ACTOR_HEADERS = {
  "Content-Type": "application/json",
  "x-actor-id": "agent-codex-1",
  "x-actor-type": "agent",
  "x-tenant-id": "iw-platform-operator",
  "x-workspace-id": "ws-platform",
};

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("deployment-mcp", () => {
  it("declares the deployment capability surface", () => {
    expect(CAPABILITIES).toEqual([
      "deployment.create",
      "deployment.status",
      "deployment.list",
      "deployment.rollback",
      "deployment.health",
    ]);
  });

  it("rejects unknown capabilities", async () => {
    const res = await buildApp(makeEnv()).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({ capability: "deployment.nuke" }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("Unknown capability");
  });

  it("fails closed when GOVERN is unavailable", async () => {
    const env = makeEnv({ GOVERN: undefined });
    const res = await buildApp(env).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({
        capability: "deployment.create",
        args: { service: "gateway", environment: "development", version: "1.2.3" },
      }),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.code).toBe("governance_denied");
  });

  it("creates a deployment through governance, adapter, spine, and timeline", async () => {
    const cfFetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ success: true, result: { id: "cf-version-1" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
    const env = makeEnv();
    const res = await buildApp(env).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({
        capability: "deployment.create",
        args: {
          service: "gateway",
          environment: "development",
          version: "1.2.3",
          gitCommit: "abc123",
        },
      }),
    });
    expect(res.status).toBe(200);
    const body: any = await res.json();
    expect(body.result.status).toBe("deploying");
    expect(body.result.deployment_id).toMatch(/^dep_/);
    expect(body.result.provider).toBe("cloudflare");
    expect(cfFetch).toHaveBeenCalled();

    // status lookup reflects the persisted record
    const statusRes = await buildApp(env).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({
        capability: "deployment.status",
        args: { deployment_id: body.result.deployment_id },
      }),
    });
    const record = ((await statusRes.json()) as any).result;
    expect(record.status).toBe("deploying");
    expect(record.provider_deployment_id).toBe("cf-version-1");
  });

  it("validates capability args with zod", async () => {
    const res = await buildApp(makeEnv()).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({
        capability: "deployment.create",
        args: { service: "gateway", environment: "not-an-env", version: "1.0.0" },
      }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toBe("VALIDATION_ERROR");
  });

  it("returns capability_not_found for a missing deployment id", async () => {
    const res = await buildApp(makeEnv()).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({
        capability: "deployment.status",
        args: { deployment_id: "dep_missing" },
      }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).code).toBe("capability_not_found");
  });

  it("blocks rollback without an approval when govern requires it", async () => {
    const env = makeEnv({
      GOVERN: jsonFetcher([
        {
          match: (u) => u.includes("/api/v1/decide"),
          respond: () => ({
            outcome: "approval_required",
            reason: "prod rollback",
            approvalToken: "tok_1",
          }),
        },
      ]),
    });
    // Seed a live deployment directly through the D1 mock.
    const d1 = env.DB as any;
    await d1
      .prepare("x")
      .bind(
        "dep_live1",
        "gateway",
        "production",
        "1.0.0",
        null,
        "live",
        "human-1",
        "cloudflare",
        1,
        null,
        "healthy",
        "cf-version-1",
        null,
        "2026-01-01T00:00:00Z",
        "2026-01-01T00:00:00Z"
      )
      .run();

    const res = await buildApp(env).request("/invoke", {
      method: "POST",
      headers: ACTOR_HEADERS,
      body: JSON.stringify({
        capability: "deployment.rollback",
        args: { deployment_id: "dep_live1" },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.result.status).toBe("approval_required");
    expect(body.result.approvalToken).toBe("tok_1");
  });

  it("enforces the deployment state machine", () => {
    expect(canTransition("requested", "deploying")).toBe(true);
    expect(canTransition("requested", "live")).toBe(false);
    expect(canTransition("live", "rolled_back")).toBe(true);
    expect(canTransition("rolled_back", "live")).toBe(false);
    expect(() => assertTransition("rolled_back", "live")).toThrow("ILLEGAL_TRANSITION");
  });
});
