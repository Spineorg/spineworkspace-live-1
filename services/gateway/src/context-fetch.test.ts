import { describe, expect, it, vi } from "vitest";
import {
  EFFECTIVE_CONFIG_AUTHORITY_HEADER,
  EFFECTIVE_CONFIG_SHA_HEADER,
  verifyContextGatewayAssertion,
} from "@spineworkspace/context-contracts";

import {
  deriveContextPermissions,
  routeContextFetchRequest as forwardContext,
  routeContextTracesRequest,
  type OneAccessContext,
} from "./context-fetch.js";

// These request-shape tests explicitly model a current legacy membership.
// Real SQLite policy/scope/revocation cases live in domain-evidence-boundary.test.
const legacyAuthorityDb = {
  prepare: () => ({
    bind: () => ({
      first: async () => ({ role: "member", metadata: "{}" }),
    }),
  }),
} as unknown as D1Database;
const routeContextFetchRequest = (...args: Parameters<typeof forwardContext>) =>
  forwardContext(args[0], args[1], args[2], args[3], args[4], legacyAuthorityDb);

const oneAccess: OneAccessContext = {
  tenantId: "tenant-a",
  principalId: "principal-1",
  sessionId: "one-access:principal-1",
  workspaceId: "workspace-1",
  roles: ["member"],
  permissions: ["context:read", "evidence:read"],
};

const ASSERTION_SECRET = "context-secret-at-least-16";

function body(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: "tenant-a",
    projection: { projectionId: "sales", viewId: "accounts" },
    selection: { entityId: "account-1", entityType: "account" },
    requestedScopes: ["entity", "evidence"],
    relationshipDepth: 2,
    returnState: { route: "/accounts", scrollOffset: 240 },
    ...overrides,
  };
}

function request(payload = body()) {
  return new Request("https://gateway.spineworkspace.com/api/v1/context:fetch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("Gateway context-fetch boundary", () => {
  it("rejects a browser tenant that conflicts with the One Access session", async () => {
    const binding = { fetch: vi.fn(async () => new Response("unexpected")) } as unknown as Fetcher;

    const response = await routeContextFetchRequest(
      request(body({ tenantId: "tenant-attacker" })),
      binding,
      oneAccess,
      ASSERTION_SECRET
    );

    expect(response.status).toBe(403);
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("derives principal, roles, and permissions from One Access and strips browser overrides", async () => {
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ contextId: "context-1" }))),
    } as unknown as Fetcher;
    const hostile = body({
      principalId: "principal-attacker",
      roles: ["owner"],
      permissions: ["store:read", "provider:invoke"],
    });

    const response = await routeContextFetchRequest(
      request(hostile),
      binding,
      oneAccess,
      ASSERTION_SECRET
    );

    expect(response.status).toBe(200);
    const forwarded = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/v1/tenants/tenant-a/context:fetch");
    expect(forwarded.headers.get("x-iw-principal-id")).toBeNull();
    expect(forwarded.headers.get("x-iw-role-ids")).toBeNull();
    expect(forwarded.headers.get("x-iw-permissions")).toBeNull();
    expect(forwarded.headers.get("x-iw-session-id")).toBeNull();
    expect(forwarded.headers.get("x-iw-workspace-id")).toBeNull();
    expect(forwarded.headers.get("x-iw-gateway-auth")).toBeNull();
    const assertion = forwarded.headers.get("x-iw-context-assertion");
    expect(assertion).toBeTruthy();
    const claim = await verifyContextGatewayAssertion(ASSERTION_SECRET, assertion!);
    expect(claim).toMatchObject({
      version: "context-gateway.v1",
      method: "POST",
      path: "/v1/tenants/tenant-a/context:fetch",
      tenantId: "tenant-a",
      principalId: "principal-1",
      sessionId: "one-access:principal-1",
      workspaceId: "workspace-1",
      roles: ["member"],
      permissions: ["context:read", "evidence:read"],
    });
    expect(await forwarded.json()).toEqual(body());
  });

  it("forwards first-class assembly intent fields to context-fetch", async () => {
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ contextId: "context-1" }))),
    } as unknown as Fetcher;
    const payload = body({
      purpose: "workbench_view",
      workId: "work-1",
      intendedCapability: "crm.account.update",
      temporalScope: { lookbackDays: 7 },
    });

    const response = await routeContextFetchRequest(
      request(payload),
      binding,
      oneAccess,
      ASSERTION_SECRET
    );

    expect(response.status).toBe(200);
    const forwarded = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(await forwarded.json()).toEqual({
      ...payload,
      tenantId: "tenant-a",
    });
  });

  it("rejects browser requests for direct storage or provider access", async () => {
    const binding = { fetch: vi.fn(async () => new Response("unexpected")) } as unknown as Fetcher;

    const response = await routeContextFetchRequest(
      request(body({ store: { binding: "DB" }, provider: "crm" })),
      binding,
      oneAccess,
      ASSERTION_SECRET
    );

    expect(response.status).toBe(400);
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("derives the role permission set server-side", () => {
    expect(deriveContextPermissions("member")).toEqual(["context:read"]);
    expect(deriveContextPermissions("owner")).toEqual([
      "context:read",
      "knowledge:read",
      "memory:read",
      "evidence:read",
      "capability:read",
      "entity360:degraded:read",
      "platform:read",
    ]);
  });

  it("fails closed when the private Gateway-to-service assertion is unavailable", async () => {
    const binding = { fetch: vi.fn(async () => new Response("unexpected")) } as unknown as Fetcher;

    const response = await routeContextFetchRequest(request(), binding, oneAccess, undefined);

    expect(response.status).toBe(503);
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("forwards a known EffectiveConfig pin and omits SHA when unknown", async () => {
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ contextId: "context-1" }))),
    } as unknown as Fetcher;
    const sha = "d".repeat(64);

    await routeContextFetchRequest(request(), binding, oneAccess, ASSERTION_SECRET, {
      configSha: sha,
      configAuthority: "compiled",
    });
    const pinned = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(pinned.headers.get(EFFECTIVE_CONFIG_SHA_HEADER)).toBe(sha);
    expect(pinned.headers.get(EFFECTIVE_CONFIG_AUTHORITY_HEADER)).toBe("compiled");

    await routeContextFetchRequest(request(), binding, oneAccess, ASSERTION_SECRET, {
      configSha: null,
      configAuthority: "unknown",
    });
    const unknown = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[1][0] as Request;
    expect(unknown.headers.get(EFFECTIVE_CONFIG_SHA_HEADER)).toBeNull();
  });

  it("does not forward a browser-supplied configuration SHA", async () => {
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ contextId: "context-1" }))),
    } as unknown as Fetcher;
    const sha = "e".repeat(64);

    await routeContextFetchRequest(
      request(body({ configSha: sha, configAuthority: "compiled" })),
      binding,
      oneAccess,
      ASSERTION_SECRET,
      { configSha: null, configAuthority: "unknown" }
    );

    const forwarded = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(forwarded.headers.get(EFFECTIVE_CONFIG_SHA_HEADER)).toBeNull();
    expect(await forwarded.json()).toEqual(body());
  });
});

describe("AUTH-01 multi-tenant One Access stamping", () => {
  it("stamps tenant-b from One Access when the browser sends a different tenantId", async () => {
    const tenantB: OneAccessContext = {
      tenantId: "tenant-b",
      principalId: "principal-b",
      sessionId: "one-access:principal-b",
      workspaceId: "workspace-b",
      roles: ["member"],
      permissions: ["context:read", "evidence:read"],
    };
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ contextId: "context-b" }))),
    } as unknown as Fetcher;

    const response = await routeContextFetchRequest(
      request(body({ tenantId: "tenant-a" })),
      binding,
      tenantB,
      ASSERTION_SECRET
    );

    expect(response.status).toBe(403);
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("forwards tenant-b context hops with assertion tenantId tenant-b", async () => {
    const tenantB: OneAccessContext = {
      tenantId: "tenant-b",
      principalId: "principal-b",
      sessionId: "one-access:principal-b",
      workspaceId: "workspace-b",
      roles: ["member"],
      permissions: ["context:read", "evidence:read"],
    };
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ contextId: "context-b" }))),
    } as unknown as Fetcher;
    const payload = body({ tenantId: "tenant-b" });

    const response = await routeContextFetchRequest(
      request(payload),
      binding,
      tenantB,
      ASSERTION_SECRET
    );

    expect(response.status).toBe(200);
    const forwarded = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/v1/tenants/tenant-b/context:fetch");
    const claim = await verifyContextGatewayAssertion(
      ASSERTION_SECRET,
      forwarded.headers.get("x-iw-context-assertion") ?? ""
    );
    expect(claim?.tenantId).toBe("tenant-b");
    expect(claim?.principalId).toBe("principal-b");
  });
});

describe("Gateway context:traces boundary", () => {
  const platformAccess: OneAccessContext = {
    ...oneAccess,
    roles: ["owner"],
    permissions: ["context:read", "platform:read"],
  };

  it("rejects a member without platform:read before hopping", async () => {
    const binding = { fetch: vi.fn(async () => new Response("unexpected")) } as unknown as Fetcher;
    const response = await routeContextTracesRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/context:traces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      binding,
      oneAccess,
      ASSERTION_SECRET
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "PLATFORM_READ_REQUIRED" });
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("rejects a browser tenant that conflicts with the One Access session", async () => {
    const binding = { fetch: vi.fn(async () => new Response("unexpected")) } as unknown as Fetcher;
    const response = await routeContextTracesRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/context:traces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId: "tenant-attacker" }),
      }),
      binding,
      platformAccess,
      ASSERTION_SECRET
    );
    expect(response.status).toBe(403);
    expect(binding.fetch).not.toHaveBeenCalled();
  });

  it("forwards a tenant-stamped traces hop and ignores browser identity fields", async () => {
    const binding = {
      fetch: vi.fn(async () => new Response(JSON.stringify({ tenantId: "tenant-a", traces: [] }))),
    } as unknown as Fetcher;
    const response = await routeContextTracesRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/context:traces", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId: "tenant-a", principalId: "attacker" }),
      }),
      binding,
      platformAccess,
      ASSERTION_SECRET
    );
    expect(response.status).toBe(200);
    const forwarded = (binding.fetch as ReturnType<typeof vi.fn>).mock.calls[0][0] as Request;
    expect(new URL(forwarded.url).pathname).toBe("/v1/tenants/tenant-a/context:traces");
    expect(await forwarded.text()).toBe("{}");
    const claim = await verifyContextGatewayAssertion(
      ASSERTION_SECRET,
      forwarded.headers.get("x-iw-context-assertion") ?? ""
    );
    expect(claim?.path).toBe("/v1/tenants/tenant-a/context:traces");
    expect(claim?.tenantId).toBe("tenant-a");
    expect(claim?.principalId).toBe("principal-1");
  });
});
