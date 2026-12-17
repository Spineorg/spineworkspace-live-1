import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleMcpInventory, type McpInventoryDeps } from "./mcp-inventory";
import {
  drainMcpDiscovery,
  inventorySnapshotHash,
  MCP_PROTOCOL_VERSION,
  parseDiscoveredPrompts,
  parseDiscoveredResources,
  parseDiscoveredTools,
} from "./mcp-discovery";
const actor = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "admin-a",
  membershipRole: "admin",
  productSessionVerified: true,
};
let sql: DatabaseSync, db: D1Database, deps: McpInventoryDeps, send: ReturnType<typeof vi.fn>;
const tool = {
  name: "company_read",
  description: "Read company",
  inputSchema: { type: "object", properties: { id: { type: "string" } } },
};
const resource = {
  uri: "crm://companies/acme",
  name: "Acme account",
  description: "Canonical CRM account resource",
  mimeType: "application/json",
};
const prompt = {
  name: "account_brief",
  description: "Build an account brief",
  arguments: [{ name: "account_id", description: "Canonical account ID", required: true }],
};
beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec(
    readFileSync(
      new NodeURL("../../../sql-migrations/d1/039_mcp_discovery.sql", import.meta.url),
      "utf8"
    )
  );
  sql.exec(
    readFileSync(
      new NodeURL("../../../sql-migrations/d1/042_mcp_server_instances.sql", import.meta.url),
      "utf8"
    )
  );
  sql.exec(
    readFileSync(
      new NodeURL(
        "../../../sql-migrations/d1/043_mcp_resource_prompt_discovery.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  sql.exec(
    "CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT); CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT); CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,role TEXT,status TEXT); INSERT INTO tenants VALUES('tenant-a','active'); INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-b','tenant-a'); INSERT INTO tenant_users VALUES('member-row','tenant-a','admin-a','admin','active');"
  );
  sql
    .prepare(
      `INSERT INTO tenant_mcp_servers
      (id,tenant_id,name,server_url,status,created_by,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`
    )
    .run(
      "server-a",
      "tenant-a",
      "Company tools",
      "https://tools.example.com/mcp",
      "pending_discovery",
      "admin-a",
      "2026-11-10T00:00:00Z",
      "2026-11-10T00:00:00Z"
    );
  db = {
    prepare(query: string) {
      let values: SQLInputValue[] = [];
      const compiled = () => {
        const statement = sql.prepare(query);
        statement.setAllowBareNamedParameters(true);
        return statement;
      };
      const args = () =>
        query.includes("?1")
          ? [Object.fromEntries(values.map((value, index) => [String(index + 1), value]))]
          : values;
      const statement = {
        bind(...next: SQLInputValue[]) {
          values = next;
          return statement;
        },
        async first() {
          return compiled().get(...(args() as SQLInputValue[])) ?? null;
        },
        async all() {
          return { success: true, results: compiled().all(...(args() as SQLInputValue[])) };
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(compiled().run(...(args() as SQLInputValue[])).changes) },
          };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  send = vi.fn(async (request: Request) => {
    const body = (await request.json()) as { id: number; method: string };
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return Response.json(
      {
        jsonrpc: "2.0",
        id: body.id,
        result:
          body.method === "initialize"
            ? {
                protocolVersion: MCP_PROTOCOL_VERSION,
                capabilities: { tools: {}, resources: {}, prompts: {} },
              }
            : body.method === "tools/list"
              ? { tools: [tool] }
              : body.method === "resources/list"
                ? { resources: [resource] }
                : { prompts: [prompt] },
      },
      { headers: { "Mcp-Session-Id": "fixture-session" } }
    );
  });
  deps = {
    DB: db,
    MCP_DISCOVERY_ALLOWED_ORIGINS: "https://tools.example.com",
    discovery: { dispatch: (scope, serverId) => drainMcpDiscovery(deps, send, scope, serverId) },
  };
});
afterEach(() => sql.close());
function request(path = "", body?: unknown, scope = actor) {
  return handleMcpInventory(
    new Request(`https://gateway.example.com/api/v1/mcp-inventory${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-expected-workspace-id": scope.workspaceId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    scope,
    deps
  );
}
async function read() {
  const result = await request();
  expect(result.status).toBe(200);
  return result.json() as Promise<{
    items: {
      revision: number;
      state: string;
      snapshotHash: string;
      reviewedHash: string;
      tools: unknown[];
      resources: unknown[];
      prompts: unknown[];
      lastError: string;
      provisioning: {
        instance: { authorizationState: string; lifecycleState: string };
        workspaceGrant: { state: string; allowedTools: string[] };
        discovery: {
          state: string;
          tools: Array<{ name: string; schemaHash: string }>;
          resources: Array<{ uri: string; metadataHash: string }>;
          prompts: Array<{ name: string; schemaHash: string }>;
        } | null;
        poolEntry: unknown;
        executionStatus: string;
      };
    }[];
    provisioningBindings: {
      bindingId: string;
      workflowState: string;
      facts: Array<{ dimension: string; state: string; reason: string | null }>;
    }[];
  }>;
}
const row = () =>
  sql.prepare("SELECT * FROM workspace_mcp_inventory").get() as Record<string, unknown>;
it("discovers bounded tool metadata and activates only the exact reviewed inventory with persisted readback", async () => {
  expect((await request("/server-a/discover", { revision: 0 })).status).toBe(202);
  const snapshot = await read();
  expect(snapshot.items[0]).toMatchObject({
    state: "discovered",
    revision: 1,
    tools: [tool],
    resources: [resource],
    prompts: [prompt],
  });
  expect(
    (await request("/server-a/activate", { revision: 1, snapshotHash: "a".repeat(64) })).status
  ).toBe(409);
  expect(
    (
      await request("/server-a/activate", {
        revision: 1,
        snapshotHash: snapshot.items[0].snapshotHash,
      })
    ).status
  ).toBe(202);
  expect((await read()).items[0]).toMatchObject({
    state: "active",
    revision: 2,
    reviewedHash: snapshot.items[0].snapshotHash,
    provisioning: {
      instance: {
        authorizationState: "pending",
        lifecycleState: "testing",
      },
      workspaceGrant: {
        state: "active",
        allowedTools: ["company_read"],
      },
      discovery: {
        state: "verified",
        tools: [{ name: "company_read", schemaHash: expect.stringMatching(/^[a-f0-9]{64}$/) }],
        resources: [{ uri: resource.uri, metadataHash: expect.stringMatching(/^[a-f0-9]{64}$/) }],
        prompts: [{ name: prompt.name, schemaHash: expect.stringMatching(/^[a-f0-9]{64}$/) }],
      },
      poolEntry: null,
      executionStatus: "blocked_instance_authorization",
    },
  });
  expect((await read()).provisioningBindings[0]).toMatchObject({
    bindingId: "server-a",
    workflowState: "active",
    facts: expect.arrayContaining([
      expect.objectContaining({ dimension: "authorized", state: "confirmed" }),
      expect.objectContaining({ dimension: "connected", state: "confirmed" }),
      expect.objectContaining({
        dimension: "executable",
        state: "unavailable",
        reason: "dynamic_endpoint_adapter_unavailable",
      }),
      expect.objectContaining({ dimension: "verified", state: "confirmed" }),
    ]),
  });
  const requests = send.mock.calls.map((call) => call[0] as Request);
  expect(requests).toHaveLength(5);
  expect(
    requests.every(
      (item) => item.headers.get("authorization") === null && item.redirect === "manual"
    )
  ).toBe(true);
  expect(requests[1].headers.get("Mcp-Session-Id")).toBe("fixture-session");
  expect(requests[2].headers.get("MCP-Protocol-Version")).toBe(MCP_PROTOCOL_VERSION);

  sql.exec(
    "UPDATE tenant_mcp_servers SET authorization_state='authorized',instance_version=instance_version+1"
  );
  expect((await read()).items[0].provisioning).toMatchObject({
    instance: {
      authorizationState: "authorized",
      lifecycleState: "active",
      instanceVersion: 2,
    },
    poolEntry: {
      authorizationState: "authorized",
      grantState: "active",
      discoveryState: "verified",
      tools: [{ name: "company_read", schemaHash: expect.stringMatching(/^[a-f0-9]{64}$/) }],
    },
    executionStatus: "dynamic_endpoint_adapter_unavailable",
  });
});
it("does not mint execution authority from discovery and preserves workspace isolation", async () => {
  await request("/server-a/discover", { revision: 0 });
  const first = await read();
  expect(first).toMatchObject({ execution: "dynamic_endpoint_adapter_unavailable" });
  expect(
    await (await request("", undefined, { ...actor, workspaceId: "workspace-b" })).json()
  ).toMatchObject({ items: [] });
  expect(
    (await request("/server-a/discover", { revision: 0 }, { ...actor, tenantId: "tenant-b" }))
      .status
  ).toBe(403);
  expect(
    (
      await request(
        "/server-a/activate",
        { revision: 1, snapshotHash: first.items[0].snapshotHash },
        { ...actor, workspaceId: "workspace-b" }
      )
    ).status
  ).toBe(409);
});
it("projects an explicitly identified platform instance through only the current workspace grant", async () => {
  await request("/server-a/discover", { revision: 0 });
  const snapshot = await read();
  await request("/server-a/activate", {
    revision: 1,
    snapshotHash: snapshot.items[0].snapshotHash,
  });
  sql.exec(
    "UPDATE tenant_mcp_servers SET owner_scope='platform',owner_target_id='spine-platform',authorization_state='authorized'"
  );
  expect((await read()).items[0].provisioning).toMatchObject({
    instance: {
      owner: {
        scope: "platform",
        targetId: "spine-platform",
        tenantId: null,
      },
    },
    workspaceGrant: {
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      state: "active",
    },
    poolEntry: {
      instanceId: "server-a",
      grantState: "active",
      discoveryState: "verified",
    },
    executionStatus: "dynamic_endpoint_adapter_unavailable",
  });
  expect(
    await (await request("", undefined, { ...actor, workspaceId: "workspace-b" })).json()
  ).toMatchObject({ items: [] });
});
it("fails closed on a user-owned instance without an explicit owner target", async () => {
  await request("/server-a/discover", { revision: 0 });
  sql.exec("UPDATE tenant_mcp_servers SET owner_scope='user',owner_target_id=NULL");
  expect((await request()).status).toBe(503);
});
it.each(["member", "viewer"])(
  "denies %s mutations while allowing current workspace reads",
  async (role) => {
    expect((await request("", undefined, { ...actor, membershipRole: role })).status).toBe(200);
    expect(
      (await request("/server-a/discover", { revision: 0 }, { ...actor, membershipRole: role }))
        .status
    ).toBe(403);
    expect(send).not.toHaveBeenCalled();
  }
);
it("denies unverified callers, wrong expected workspace and missing stores", async () => {
  expect((await request("", undefined, { ...actor, productSessionVerified: false })).status).toBe(
    401
  );
  expect(
    (
      await handleMcpInventory(
        new Request("https://gateway.example.com/api/v1/mcp-inventory"),
        actor,
        deps
      )
    ).status
  ).toBe(409);
  deps.DB = undefined;
  expect((await request()).status).toBe(503);
});
it("requires configured private discovery runtime before queueing", async () => {
  deps.discovery = undefined;
  expect((await request("/server-a/discover", { revision: 0 })).status).toBe(503);
  expect(row()).toBeUndefined();
});
it("coalesces simultaneous discovery requests through durable revision claims", async () => {
  const replies = await Promise.all([
    request("/server-a/discover", { revision: 0 }),
    request("/server-a/discover", { revision: 0 }),
  ]);
  expect(replies.map((item) => item.status).sort()).toEqual([202, 409]);
  expect(send).toHaveBeenCalledTimes(5);
});
it.each([
  "https://127.0.0.1/mcp",
  "https://[::1]/mcp",
  "https://localhost/mcp",
  "https://private.internal/mcp",
  "https://unapproved.example.com/mcp",
  "https://tools.example.com/mcp?token=secret",
])("refuses unsafe or unapproved destination %s", async (destination) => {
  sql.prepare("UPDATE tenant_mcp_servers SET server_url=?").run(destination);
  await request("/server-a/discover", { revision: 0 });
  expect(row().last_error).toBe("mcp_destination_not_approved");
  expect(send).not.toHaveBeenCalled();
});
it.each([301, 302, 401, 403])(
  "does not follow redirect or bypass authentication (%s)",
  async (status) => {
    send.mockResolvedValue(
      new Response(null, { status, headers: { location: "https://127.0.0.1" } })
    );
    await request("/server-a/discover", { revision: 0 });
    expect(row().state).toBe("failed");
    expect(send).toHaveBeenCalledTimes(1);
  }
);
it("fails unsupported protocol before listing tools", async () => {
  send.mockImplementation(async (request: Request) => {
    const body = (await request.json()) as { id: number };
    return Response.json({
      jsonrpc: "2.0",
      id: body.id,
      result: { protocolVersion: "1999-01-01", capabilities: { tools: {} } },
    });
  });
  await request("/server-a/discover", { revision: 0 });
  expect(row().last_error).toBe("mcp_protocol_mismatch");
  expect(send).toHaveBeenCalledTimes(1);
});
it.each(["duplicate", "cursor", "pages", "depth", "size", "sse"])(
  "rejects untrusted inventory overflow or ambiguity: %s",
  async (mode) => {
    const original = send.getMockImplementation()!;
    let pages = 0;
    send.mockImplementation(async (request: Request) => {
      const body = (await request.clone().json()) as { id: number; method: string };
      if (body.method !== "tools/list") return original(request);
      pages++;
      if (mode === "sse")
        return new Response("data: {}", { headers: { "content-type": "text/event-stream" } });
      if (mode === "size")
        return new Response(" ".repeat(140000), {
          headers: { "content-type": "application/json" },
        });
      const deep = Array.from({ length: 12 }).reduce<Record<string, unknown>>(
        (value) => ({ nested: value }),
        {}
      );
      return Response.json({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          tools:
            mode === "duplicate"
              ? [tool, tool]
              : mode === "depth"
                ? [{ ...tool, inputSchema: { type: "object", properties: deep } }]
                : [],
          ...(mode === "cursor"
            ? { nextCursor: "repeat" }
            : mode === "pages"
              ? { nextCursor: `page-${pages}` }
              : {}),
        },
      });
    });
    await request("/server-a/discover", { revision: 0 });
    expect(row().state).toBe("failed");
    expect(row().snapshot_hash).toBeNull();
    expect(pages).toBeLessThanOrEqual(5);
  }
);
it("rejects invalid tool names and schema types", () => {
  expect(() => parseDiscoveredTools([{ ...tool, name: "../call" }])).toThrow();
  expect(() => parseDiscoveredTools([{ ...tool, inputSchema: { type: "string" } }])).toThrow();
});
it("rejects malformed resource and prompt metadata", () => {
  expect(() => parseDiscoveredResources([{ ...resource, uri: "bad\u0000uri" }])).toThrow();
  expect(() =>
    parseDiscoveredPrompts([{ ...prompt, arguments: [{ name: "../account", required: true }] }])
  ).toThrow();
});
it("preserves verified tool-only snapshots created before resource discovery", async () => {
  await request("/server-a/discover", { revision: 0 });
  const stored = row();
  const tools = parseDiscoveredTools(JSON.parse(String(stored.tools_json)));
  const legacyHash = await inventorySnapshotHash("https://tools.example.com/mcp", tools);
  sql
    .prepare(
      "UPDATE workspace_mcp_inventory SET snapshot_hash=?,resources_json=NULL,prompts_json=NULL"
    )
    .run(legacyHash);
  expect((await read()).items[0]).toMatchObject({
    snapshotHash: legacyHash,
    tools: [tool],
    resources: [],
    prompts: [],
  });
});
it("pause or revoke during discovery fences late responses and prevents further network requests", async () => {
  let release: (() => void) | undefined;
  const original = send.getMockImplementation()!;
  send.mockImplementation(async (request: Request) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return original(request);
  });
  const pending = request("/server-a/discover", { revision: 0 });
  await vi.waitFor(() => expect(release).toBeTruthy());
  expect((await request("/server-a/revoke", { revision: 1 })).status).toBe(202);
  release!();
  await pending;
  expect(row()).toMatchObject({ state: "revoked", snapshot_hash: null, revision: 2 });
  expect(send).toHaveBeenCalledTimes(1);
  expect((await request("/server-a/discover", { revision: 2 })).status).toBe(409);
});
it("scheduled drain recovers an expired worker lease without accepting the previous claim", async () => {
  deps.defer = () => {};
  deps.discovery = { dispatch: async () => ({ available: true, attempted: 0 }) };
  await request("/server-a/discover", { revision: 0 });
  sql
    .prepare(
      "UPDATE workspace_mcp_inventory SET state='discovering',attempt=1,claim_id='expired',lease_until='2020-01-01T00:00:00.000Z'"
    )
    .run();
  expect(await drainMcpDiscovery(deps, send)).toEqual({ available: true, attempted: 1 });
  expect(row()).toMatchObject({ state: "discovered", attempt: 2, claim_id: null });
});
it("requires another exact snapshot review after rediscovery and uses CAS for pause", async () => {
  await request("/server-a/discover", { revision: 0 });
  let snapshot = (await read()).items[0];
  await request("/server-a/activate", { revision: 1, snapshotHash: snapshot.snapshotHash });
  expect((await request("/server-a/pause", { revision: 1 })).status).toBe(409);
  expect((await request("/server-a/pause", { revision: 2 })).status).toBe(202);
  await request("/server-a/discover", { revision: 3 });
  snapshot = (await read()).items[0];
  expect(snapshot).toMatchObject({ state: "discovered", revision: 4, reviewedHash: null });
});
it("does not convert failed or malformed database reads into empty inventory", async () => {
  const prepare = db.prepare.bind(db);
  vi.spyOn(db, "prepare").mockImplementation((query) =>
    query.includes("SELECT i.*,s.name")
      ? ({
          bind: () => ({ all: async () => ({ success: false, results: [] }) }),
        } as unknown as D1PreparedStatement)
      : prepare(query)
  );
  expect((await request()).status).toBe(503);
});
it.each(["discover", "activate", "pause", "revoke"])(
  "fences %s against membership revocation at the write boundary",
  async (action) => {
    if (action !== "discover") await request("/server-a/discover", { revision: 0 });
    const before = row(),
      prepare = db.prepare.bind(db);
    let invalidated = false;
    vi.spyOn(db, "prepare").mockImplementation((query) => {
      const statement = prepare(query);
      if (
        !invalidated &&
        (query.startsWith("INSERT INTO workspace_mcp_inventory") ||
          query.startsWith("UPDATE workspace_mcp_inventory"))
      ) {
        invalidated = true;
        sql.exec("UPDATE tenant_users SET status='revoked'");
      }
      return statement;
    });
    const response = await request(`/server-a/${action}`, {
      revision: action === "discover" ? 0 : 1,
      ...(action === "activate" ? { snapshotHash: before.snapshot_hash } : {}),
    });
    expect(response.status).toBe(409);
    expect(row()?.state).toBe(before?.state);
  }
);
it.each(["guest", "host"])("denies %s inventory reads", async (membershipRole) => {
  expect((await request("", undefined, { ...actor, membershipRole })).status).toBe(403);
});
it("refuses background discovery after the requesting administrator loses access", async () => {
  deps.discovery = { dispatch: async () => ({ available: true, attempted: 0 }) };
  await request("/server-a/discover", { revision: 0 });
  sql.exec("UPDATE tenant_users SET role='member'");
  expect(await drainMcpDiscovery(deps, send)).toEqual({ available: true, attempted: 0 });
  expect(send).not.toHaveBeenCalled();
});
it("refuses the late discovery result when membership is revoked during network IO", async () => {
  const original = send.getMockImplementation()!;
  send.mockImplementation(async (request: Request) => {
    const response = await original(request);
    sql.exec("UPDATE tenant_users SET status='revoked'");
    return response;
  });
  await request("/server-a/discover", { revision: 0 });
  expect(row().snapshot_hash).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});
it("binds activation to the endpoint whose snapshot was discovered", async () => {
  await request("/server-a/discover", { revision: 0 });
  const snapshot = row();
  sql.exec("UPDATE tenant_mcp_servers SET server_url='https://other.example.com/mcp'");
  expect(
    (await request("/server-a/activate", { revision: 1, snapshotHash: snapshot.snapshot_hash }))
      .status
  ).toBe(409);
});
it("shows a changed registered endpoint as stale and requires rediscovery instead of green activation", async () => {
  await request("/server-a/discover", { revision: 0 });
  const initial = row();
  await request("/server-a/activate", { revision: 1, snapshotHash: initial.snapshot_hash });
  sql.exec("UPDATE tenant_mcp_servers SET server_url='https://other.example.com/mcp'");
  const result = await read();
  expect(result.items[0]).toMatchObject({
    state: "stale",
    reviewedHash: null,
    lastError: "mcp_endpoint_changed_rediscovery_required",
  });
  expect(result.provisioningBindings[0]).toMatchObject({
    workflowState: "awaiting_authorization",
    facts: expect.arrayContaining([
      expect.objectContaining({ dimension: "authorized", state: "stale" }),
      expect.objectContaining({ dimension: "connected", state: "stale" }),
      expect.objectContaining({ dimension: "verified", state: "stale" }),
      expect.objectContaining({ dimension: "executable", state: "unavailable" }),
    ]),
  });
});
it.each(["tools", "resources", "prompts", "reviewed_hash"])(
  "fails closed on corrupt %s evidence",
  async (mode) => {
    await request("/server-a/discover", { revision: 0 });
    const initial = row();
    await request("/server-a/activate", { revision: 1, snapshotHash: initial.snapshot_hash });
    sql.exec(
      mode === "tools"
        ? "UPDATE workspace_mcp_inventory SET tools_json='[]'"
        : mode === "resources"
          ? "UPDATE workspace_mcp_inventory SET resources_json='[]'"
          : mode === "prompts"
            ? "UPDATE workspace_mcp_inventory SET prompts_json='[]'"
            : "UPDATE workspace_mcp_inventory SET reviewed_hash='bad'"
    );
    expect((await request()).status).toBe(503);
  }
);
it("rejects a corrupt tool snapshot at activation even when the supplied hash matches the stored hash", async () => {
  await request("/server-a/discover", { revision: 0 });
  const initial = row();
  sql.exec("UPDATE workspace_mcp_inventory SET tools_json='[]'");
  expect(
    (await request("/server-a/activate", { revision: 1, snapshotHash: initial.snapshot_hash }))
      .status
  ).toBe(409);
});
it("stops reading an oversized streaming command before creating an owner row", async () => {
  let pulled = 0,
    cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(600));
    },
    cancel() {
      cancelled = true;
    },
  });
  const oversized = new Request(
    "https://gateway.example.com/api/v1/mcp-inventory/server-a/discover",
    {
      method: "POST",
      headers: { "x-expected-workspace-id": actor.workspaceId },
      body: stream,
      duplex: "half",
    } as RequestInit
  );
  expect((await handleMcpInventory(oversized, actor, deps)).status).toBe(400);
  expect(cancelled).toBe(true);
  expect(pulled).toBeLessThan(5);
  expect(row()).toBeUndefined();
});
