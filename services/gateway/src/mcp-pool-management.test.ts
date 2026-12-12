import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleMcpRegistryManagement,
  type McpManagementEnv,
  type McpManagementScope,
} from "./mcp-pool-management";

const dbs: DatabaseSync[] = [];
afterEach(() => dbs.splice(0).forEach((d) => d.close()));

function makeDb() {
  const raw = new DatabaseSync(":memory:");
  dbs.push(raw);
  raw.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'active');
    CREATE TABLE platform_operators (
      principal_id TEXT NOT NULL, tenant_id TEXT NOT NULL, role TEXT NOT NULL,
      status TEXT NOT NULL, granted_at TEXT, granted_by TEXT, expires_at TEXT
    );
    CREATE TABLE oauth_clients (
      client_id TEXT PRIMARY KEY, client_name TEXT NOT NULL, tenant_id TEXT NOT NULL,
      allowed_scopes TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT
    );
    INSERT INTO tenants VALUES ('tenant-a', 'active'), ('tenant-b', 'active');
    INSERT INTO oauth_clients VALUES ('claude-desktop', 'Claude Desktop', 'tenant-a', '["mcp:tools","tenant:read"]', 1, '2026-11-24T00:00:00Z');
  `);
  raw.exec(
    readFileSync(
      new NodeURL("../../../sql-migrations/d1/045_mcp_tenant_pool_and_audit.sql", import.meta.url),
      "utf8"
    )
  );
  const db = {
    prepare(query: string) {
      return {
        bind(...values: (string | number | null)[]) {
          return {
            async first() {
              return raw.prepare(query).get(...values) ?? null;
            },
            async all() {
              return { success: true, results: raw.prepare(query).all(...values) };
            },
            async run() {
              return { meta: { changes: Number(raw.prepare(query).run(...values).changes) } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { raw, db };
}

function makeEnv(
  db: D1Database,
  overrides: Partial<McpManagementEnv> = {}
): McpManagementEnv & {
  poolCalls: { path: string; headers: Record<string, string>; body: any }[];
  governCalls: { path: string; body: any }[];
  hermesCalls: { path: string; body: any }[];
  devCalls: { path: string; headers: Record<string, string>; body: any }[];
} {
  const poolCalls: { path: string; headers: Record<string, string>; body: any }[] = [];
  const governCalls: { path: string; body: any }[] = [];
  const hermesCalls: { path: string; body: any }[] = [];
  const devCalls: { path: string; headers: Record<string, string>; body: any }[] = [];

  const services = [
    {
      id: "spine",
      name: "Spine MCP",
      version: "1.0.0",
      visibility: "internal",
      capabilities: [{ name: "connections.get" }, { name: "connections.create" }],
    },
    {
      id: "deployment",
      name: "Deployment MCP",
      version: "1.0.0",
      visibility: "internal",
      capabilities: [{ name: "deployment.create" }],
    },
    {
      id: "dev-mcp",
      name: "Spine Dev MCP",
      version: "1.0.0",
      visibility: "internal",
      capabilities: [{ name: "dev.agent.discover" }],
    },
  ];

  return {
    DB: db,
    ENVIRONMENT: "production",
    MCP_POOL_API_KEY: "pool-key",
    SERVICE_SECRET: "svc-secret",
    DEV_MCP_INGRESS_SECRET: "dev-ingress-secret",
    poolCalls,
    governCalls,
    hermesCalls,
    devCalls,
    MCP_POOL: {
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = new URL(typeof input === "string" ? input : input.toString());
        const headers: Record<string, string> = {};
        new Headers(init?.headers).forEach((v, k) => {
          headers[k] = v;
        });
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        poolCalls.push({ path: u.pathname, headers, body });

        if (u.pathname === "/registry") {
          const opTenant = headers["x-tenant-id"] === "iw-platform-operator";
          const visible = opTenant ? services : services.filter((s) => s.id === "spine");
          return Response.json({
            success: true,
            data: {
              controlPlane: "mcp-registry",
              services: visible,
              capabilities: visible.flatMap((s) => s.capabilities.map((c) => c.name)),
              entries: visible.map((s) => ({
                version: "mcp-registry-entry.v1",
                resourceId: `mcp:${s.id}`,
                serverKey: s.id,
                serverName: s.name,
                releaseVersion: "1.0.0",
                trust: "first_party",
                supportedBindingSubjects: ["platform", "organization"],
                registrationStatus: "published",
                plane: s.id === "dev-mcp" ? "development" : "operational",
                declaredCapabilities: s.capabilities.map((c) => c.name),
                allowedTenants: s.id === "spine" ? [] : ["iw-platform-operator"],
                status: "healthy",
              })),
            },
          });
        }
        if (u.pathname === "/registry/entries") {
          return Response.json({
            success: true,
            data: { entries: services.map((s) => ({ serverKey: s.id, name: s.name })) },
          });
        }
        if (u.pathname === "/invoke") {
          return Response.json({ success: true, data: { result: { id: "conn-1" } } });
        }
        return Response.json({ success: true, data: { overall: "healthy", total: 1 } });
      }),
    } as unknown as Fetcher,
    GOVERN: {
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = new URL(typeof input === "string" ? input : input.toString());
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        governCalls.push({ path: u.pathname, body });
        if (u.pathname === "/v1/capability/prepare") {
          return Response.json(
            { execution_plan: { id: "xpl_1" }, governance_decision: { id: "gdc_1", decision: "approval_required" } },
            { status: 201 }
          );
        }
        if (u.pathname === "/v1/approvals") {
          return Response.json({ approval_token: "signed-approval-token" }, { status: 200 });
        }
        return Response.json({ error: "not_found" }, { status: 404 });
      }),
    } as unknown as Fetcher,
    HERMES: {
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = new URL(typeof input === "string" ? input : input.toString());
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        hermesCalls.push({ path: u.pathname, body });
        return Response.json({ complete: true, reconciliation: { id: "rec_1", state: "reconciled" } });
      }),
    } as unknown as Fetcher,
    DEV_MCP: {
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = new URL(typeof input === "string" ? input : input.toString());
        const headers: Record<string, string> = {};
        new Headers(init?.headers).forEach((v, k) => {
          headers[k] = v;
        });
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        devCalls.push({ path: u.pathname, headers, body });
        return Response.json({ ok: true, tool: "agent_discover", result: { agents: [] } });
      }),
    } as unknown as Fetcher,
    ...overrides,
  };
}

const customerScope: McpManagementScope = {
  tenantId: "tenant-a",
  workspaceId: "ws-a",
  actorId: "user-a",
  membershipRole: "admin",
  productSessionVerified: true,
};

describe("Gateway MCP Registry management & isolation (SEC-02..SEC-05)", () => {
  it("blocks raw legacy /api/v1/mcp-pool/invoke and /register passthrough with 403", async () => {
    const { db } = makeDb();
    const env = makeEnv(db);
    for (const path of ["/api/v1/mcp-pool/invoke", "/api/v1/mcp-pool/register", "/api/v1/mcp-registry/invoke"]) {
      const res = await handleMcpRegistryManagement(
        new Request(`https://gateway.spineworkspace.com${path}`, {
          method: "POST",
          body: JSON.stringify({ capability: "connections.get" }),
        }),
        customerScope,
        env
      );
      expect(res?.status).toBe(403);
    }
    expect(env.poolCalls).toHaveLength(0);
  });

  it("excludes operator/dev-mcp services from customer /catalog and /overview, and derives verified tenant identity", async () => {
    const { db } = makeDb();
    const env = makeEnv(db);
    const res = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/catalog", {
        headers: { "x-tenant-id": "iw-platform-operator" },
      }),
      customerScope,
      env
    );
    expect(res?.status).toBe(200);
    const body = (await res?.json()) as { entries: Array<{ serverKey: string }> };
    expect(body.entries.map((e) => e.serverKey)).toEqual(["spine"]);
    expect(env.poolCalls[0]?.headers["x-tenant-id"]).toBe("tenant-a");
  });

  it("enforces suspended pool, immediate revocation, effective-tools policies, and Governance->Hermes writes with audit trail", async () => {
    const { db } = makeDb();
    const env = makeEnv(db);

    // 1. Authorized read executes and writes audit row
    const readRes = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/playground/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instanceId: "spine", capability: "connections.get", args: { id: "c1" } }),
      }),
      customerScope,
      env
    );
    expect(readRes?.status).toBe(200);
    expect(env.poolCalls.filter((c) => c.path === "/invoke")).toHaveLength(1);

    // 2. Write capability without approval routes to Governance /prepare (never direct MCP_POOL invoke)
    const writePrep = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/playground/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instanceId: "spine", capability: "connections.create", args: { name: "hs" } }),
      }),
      customerScope,
      env
    );
    expect(writePrep?.status).toBe(202);
    expect(env.governCalls[0]?.path).toBe("/v1/capability/prepare");
    expect(env.poolCalls.filter((c) => c.path === "/invoke")).toHaveLength(1);

    // 3. Approved write routes through Govern /approvals -> Hermes /execute
    const writeExec = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/playground/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          instanceId: "spine",
          capability: "connections.create",
          args: { name: "hs" },
          approvalReference: "apr_1",
          executionPlanId: "xpl_1",
          governanceDecisionId: "gdc_1",
        }),
      }),
      customerScope,
      env
    );
    expect(writeExec?.status).toBe(200);
    expect(env.hermesCalls).toHaveLength(1);

    // 4. Suspending the tenant pool denies the very next read call
    const suspendRes = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/tenant", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ state: "suspended", reason: "incident-check" }),
      }),
      customerScope,
      env
    );
    expect(suspendRes?.status).toBe(200);

    const deniedRead = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/playground/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instanceId: "spine", capability: "connections.get", args: {} }),
      }),
      customerScope,
      env
    );
    expect(deniedRead?.status).toBe(403);
    expect(await deniedRead?.json()).toMatchObject({ error: "pool_not_active" });

    // 5. History area returns attributable audit rows
    const historyRes = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/mcp-registry/history"),
      customerScope,
      env
    );
    expect(historyRes?.status).toBe(200);
    const historyBody = (await historyRes?.json()) as { items: unknown[] };
    expect(historyBody.items.length).toBeGreaterThanOrEqual(4);
  });

  it("gates /api/v1/dev-mcp/* strictly on active platform_operators grant (SEC-05)", async () => {
    const { raw, db } = makeDb();
    const env = makeEnv(db);

    const denied = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/dev-mcp/tools"),
      customerScope,
      env
    );
    expect(denied?.status).toBe(403);
    expect(env.devCalls).toHaveLength(0);

    raw.exec(`INSERT INTO platform_operators VALUES ('user-a', 'tenant-a', 'operator', 'active', '2026-11-24T00:00:00Z', 'founder', NULL);`);

    const allowed = await handleMcpRegistryManagement(
      new Request("https://gateway.spineworkspace.com/api/v1/dev-mcp/tools"),
      customerScope,
      env
    );
    expect(allowed?.status).toBe(200);
    expect(env.devCalls[0]?.headers["x-dev-mcp-ingress"]).toBe("dev-ingress-secret");
    expect(env.devCalls[0]?.headers["x-spine-dev-permissions"]).toBe("dev:read,dev:write");
  });
});
