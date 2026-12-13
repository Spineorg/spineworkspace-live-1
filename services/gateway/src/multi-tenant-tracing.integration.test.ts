import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import gateway, { type Env } from "./index";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";
import {
  parseBaggage,
  parseTraceparent,
  createTraceparent,
  formatTraceLogPrefix,
  resolveMultiTenantTraceContext,
} from "@spineworkspace/context-contracts";

const identity = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./identity-principal", () => ({ resolveIdentityPrincipal: identity.resolve }));

describe("Multi-Tenant Distributed Tracing & W3C Baggage Ingress/Egress", () => {
  let raw: DatabaseSync;
  let env: Env;
  let tenantId: string;
  let principalId: string;
  let email: string;
  let capturedHeaders: Headers | null = null;
  const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext;

  beforeEach(() => {
    resetEffectiveConfigBootForTests();
    capturedHeaders = null;
    tenantId = "tenant-trace-101";
    principalId = "user-trace-202";
    email = "tracer@spineworkspace.com";

    raw = new DatabaseSync(":memory:");
    raw.exec(`
      CREATE TABLE tenants (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL,
        plan TEXT NOT NULL DEFAULT 'free', status TEXT NOT NULL DEFAULT 'active',
        settings TEXT DEFAULT '{}', metadata TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT
      );
      CREATE TABLE tenant_users (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
        email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
        metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT, updated_at TEXT,
        UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email)
      );
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
        type TEXT DEFAULT 'production', settings TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT
      );
    `);

    raw.prepare("INSERT INTO tenants (id, name, slug) VALUES (?, 'Tracing Org', ?)").run(tenantId, tenantId);
    raw.prepare("INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role) VALUES (?, ?, ?, ?, 'Tracer', 'member')")
      .run(randomUUID(), tenantId, principalId, email);
    raw.prepare("INSERT INTO workspaces (id, tenant_id, name) VALUES (?, ?, 'Primary Workspace')")
      .run(`ws-${tenantId}`, tenantId);

    const statement = (sql: string, params: Array<string | number | null> = []) => ({
      bind: (...args: unknown[]) => statement(sql, args as Array<string | number | null>),
      async first<T>() { return (raw.prepare(sql).get(...params) as T | undefined) ?? null; },
      async all<T>() { return { results: raw.prepare(sql).all(...params) as T[] }; },
      async run() { return { meta: { changes: Number(raw.prepare(sql).run(...params).changes) } }; },
    });

    // Mock internal worker binding (e.g. HERMES or CONTINUITY)
    const mockHermesFetcher = {
      fetch: vi.fn(async (req: Request) => {
        capturedHeaders = new Headers(req.headers);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    };

    env = {
      ENVIRONMENT: "test",
      DESCOPE_PROJECT_ID: "fixture-project",
      DESCOPE_MANAGEMENT_KEY: "fixture-management",
      ALLOWED_ORIGINS: "https://app.spineworkspace.com",
      DB: { prepare: (sql: string) => statement(sql) },
      TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
      RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => undefined) },
      HERMES: mockHermesFetcher,
    } as unknown as Env;

    identity.resolve.mockResolvedValue({
      userId: principalId,
      email,
      tenantId,
      membershipTenantIds: [tenantId],
      roles: ["member"],
      needsTenantSelection: false,
      surface: "spineworkspace-web",
    });
  });

  afterEach(() => {
    raw.close();
    vi.clearAllMocks();
  });

  it("propagates existing W3C traceparent with child span ID on internal hops", async () => {
    const parentTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const parentSpanId = "00f067aa0ba902b7";
    const inboundTraceparent = `00-${parentTraceId}-${parentSpanId}-01`;

    const req = new Request("https://app.spineworkspace.com/api/v1/hermes/execute", {
      method: "POST",
      headers: {
        Authorization: "Bearer token-valid",
        "Content-Type": "application/json",
        traceparent: inboundTraceparent,
      },
      body: JSON.stringify({ confirmation: "execute" }),
    });

    const res = await gateway.fetch(req, env, ctx);
    expect(res.status).toBe(200);
    expect(capturedHeaders).not.toBeNull();

    // W3C Traceparent verification
    const outboundTraceparent = capturedHeaders!.get("traceparent");
    expect(outboundTraceparent).not.toBeNull();
    const parsed = parseTraceparent(outboundTraceparent);
    expect(parsed?.traceId).toBe(parentTraceId);
    expect(parsed?.spanId).not.toBe(parentSpanId); // child span minted
    expect(parsed?.sampled).toBe(true);

    // W3C Baggage verification
    const outboundBaggage = parseBaggage(capturedHeaders!.get("baggage"));
    expect(outboundBaggage["tenant.id"]).toBe(tenantId);
    expect(outboundBaggage["user.id"]).toBe(principalId);
    expect(outboundBaggage["principal.id"]).toBe(principalId);

    // Backward-compatibility correlation header
    expect(capturedHeaders!.get("x-correlation-id")).toBe(parentTraceId);
    expect(capturedHeaders!.get("x-tenant-id")).toBe(tenantId);
    expect(capturedHeaders!.get("x-user-id")).toBe(principalId);
  });

  it("mints new W3C traceparent when incoming request lacks one", async () => {
    const req = new Request("https://app.spineworkspace.com/api/v1/hermes/execute", {
      method: "POST",
      headers: {
        Authorization: "Bearer token-valid",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ confirmation: "execute" }),
    });

    const res = await gateway.fetch(req, env, ctx);
    expect(res.status).toBe(200);
    expect(capturedHeaders).not.toBeNull();

    const outboundTraceparent = capturedHeaders!.get("traceparent");
    expect(outboundTraceparent).not.toBeNull();
    const parsed = parseTraceparent(outboundTraceparent);
    expect(parsed).not.toBeNull();
    expect(parsed!.traceId).toHaveLength(32);
    expect(parsed!.spanId).toHaveLength(16);

    const outboundBaggage = parseBaggage(capturedHeaders!.get("baggage"));
    expect(outboundBaggage["tenant.id"]).toBe(tenantId);
    expect(outboundBaggage["user.id"]).toBe(principalId);
  });

  it("strips and overwrites spoofed client baggage with verified session identity", async () => {
    const maliciousBaggage = "tenant.id=tenant-victim,user.id=user-victim,untrusted.custom=foo";
    const req = new Request("https://app.spineworkspace.com/api/v1/hermes/execute", {
      method: "POST",
      headers: {
        Authorization: "Bearer token-valid",
        "Content-Type": "application/json",
        baggage: maliciousBaggage,
      },
      body: JSON.stringify({ confirmation: "execute" }),
    });

    const res = await gateway.fetch(req, env, ctx);
    expect(res.status).toBe(200);
    expect(capturedHeaders).not.toBeNull();

    const outboundBaggage = parseBaggage(capturedHeaders!.get("baggage"));
    // Verified session identity MUST overwrite spoofed client values!
    expect(outboundBaggage["tenant.id"]).toBe(tenantId);
    expect(outboundBaggage["tenant.id"]).not.toBe("tenant-victim");
    expect(outboundBaggage["user.id"]).toBe(principalId);
    expect(outboundBaggage["user.id"]).not.toBe("user-victim");
    expect(capturedHeaders!.get("x-tenant-id")).toBe(tenantId);
  });

  it("denies 403 if client attempts cross-tenant header spoofing", async () => {
    const req = new Request("https://app.spineworkspace.com/api/v1/hermes/execute", {
      method: "POST",
      headers: {
        Authorization: "Bearer token-valid",
        "Content-Type": "application/json",
        "x-tenant-id": "tenant-unauthorized",
      },
      body: JSON.stringify({ confirmation: "execute" }),
    });

    const res = await gateway.fetch(req, env, ctx);
    expect(res.status).toBe(403);
  });

  it("downstream services format the exact canonical 5-tier correlation log prefix", () => {
    const context = resolveMultiTenantTraceContext({
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      tenantId: "abc123",
      workspaceId: "xyz789",
      principalId: "user42",
      connectorId: "hubspot",
      accountId: "CRMA12345",
    });

    const logPrefix = formatTraceLogPrefix(context);
    expect(logPrefix).toBe(
      "trace_id=4bf92f3577b34da6a3ce929d0e0e4736 tenant.id=abc123 workspace.id=xyz789 user.id=user42 connector.id=hubspot account.id=CRMA12345"
    );
  });
});
