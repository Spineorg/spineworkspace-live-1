import { describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import {
  StreamHubDO,
  broadcastEvent,
  createSSEResponse,
  emitLog,
  emitOutcome,
  emitStatus,
  type StreamEnv,
} from "../src/stream";
import type { ExecutionTask } from "../src/types";
import {
  APPROVAL_SIGNING_SECRET,
  ConnectorStub,
  GovernStub,
  SERVICE_SECRET,
  TENANT,
  WORKSPACE,
  buildAuthority,
  commandBody,
  humanActor,
} from "./govern-stub";

function memoryKV() {
  const data = new Map<string, string>();
  return {
    data,
    get: vi.fn(async (key: string) => data.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
  };
}

function recordingHub() {
  const fetch = vi.fn(
    async (_request: Request) =>
      new Response(":ok\n\n", { headers: { "content-type": "text/event-stream" } })
  );
  return { idFromName: vi.fn((name: string) => name), get: vi.fn(() => ({ fetch })), fetch };
}

const scope = { tenantId: TENANT, workspaceId: WORKSPACE, executionId: "exec-shared" };
const headers = {
  "x-service-secret": SERVICE_SECRET,
  "x-tenant-id": TENANT,
  "x-workspace-id": WORKSPACE,
  "x-user-id": humanActor.actorId,
};

async function routeFixture() {
  const authority = await buildAuthority();
  const govern = new GovernStub();
  govern.add(authority);
  const kv = memoryKV();
  kv.data.set(
    `execution:${TENANT}:${scope.executionId}`,
    JSON.stringify({
      execution_id: scope.executionId,
      execution_plan_id: authority.plan.id,
    })
  );
  const hub = recordingHub();
  const env = { SERVICE_SECRET, GOVERN: govern, EXECUTION_META: kv, STREAM_HUB: hub };
  return { authority, govern, kv, hub, env };
}

async function streamRequest(env: unknown, additions: Record<string, string> = {}) {
  return app.request(
    `/stream/${scope.executionId}`,
    { headers: { ...headers, ...additions } },
    env as never
  );
}

describe("Hermes stream admission checks persisted ownership", () => {
  it.each(["", "forged"])(
    "rejects raw scope headers without a private assertion (%s)",
    async (assertion) => {
      const { env, hub, kv } = await routeFixture();
      const res = await streamRequest(env, { "x-service-secret": assertion });
      expect(res.status).toBe(403);
      expect(kv.get).not.toHaveBeenCalled();
      expect(hub.get).not.toHaveBeenCalled();
    }
  );

  it.each(["x-tenant-id", "x-workspace-id", "x-user-id"])("requires verified %s", async (name) => {
    const { env, hub } = await routeFixture();
    expect((await streamRequest(env, { [name]: "" })).status).toBe(400);
    expect(hub.get).not.toHaveBeenCalled();
  });

  it.each(["EXECUTION_META", "GOVERN", "STREAM_HUB"])("fails closed without %s", async (name) => {
    const { env, hub } = await routeFixture();
    expect((await streamRequest({ ...env, [name]: undefined })).status).toBe(503);
    expect(hub.get).not.toHaveBeenCalled();
  });

  it("refuses an unknown execution rather than allocating a public stream", async () => {
    const { env, hub, kv } = await routeFixture();
    kv.data.clear();
    expect((await streamRequest(env)).status).toBe(404);
    expect(hub.get).not.toHaveBeenCalled();
  });

  it.each([
    "not-json",
    "null",
    '{"execution_id":"other","execution_plan_id":"p"}',
    '{"execution_id":"exec-shared"}',
  ])("refuses invalid cache pointers: %s", async (raw) => {
    const { env, hub, kv } = await routeFixture();
    kv.data.set(`execution:${TENANT}:${scope.executionId}`, raw);
    expect((await streamRequest(env)).status).toBe(503);
    expect(hub.get).not.toHaveBeenCalled();
  });

  it.each(["workspaceId", "actorId", "tenantId", "id"])(
    "does not accept a mismatched persisted plan %s",
    async (field) => {
      const { env, hub, authority } = await routeFixture();
      const govern = {
        fetch: vi.fn(async () =>
          Response.json({ execution_plan: { ...authority.plan, [field]: "someone-else" } })
        ),
      };
      expect((await streamRequest({ ...env, GOVERN: govern })).status).toBe(404);
      expect(hub.get).not.toHaveBeenCalled();
    }
  );

  it.each([404, 503])("does not fall back to KV when Govern returns %s", async (status) => {
    const { env, hub } = await routeFixture();
    const govern = {
      fetch: vi.fn(async () => Response.json({ error: "unavailable" }, { status })),
    };
    expect((await streamRequest({ ...env, GOVERN: govern })).status).toBe(status);
    expect(hub.get).not.toHaveBeenCalled();
  });

  it("admits only the owned execution and stamps verified stream scope", async () => {
    const { env, hub, govern } = await routeFixture();
    const fetch = vi.spyOn(govern, "fetch");
    const response = await streamRequest(env);
    expect(response.status).toBe(200);
    expect(hub.idFromName).toHaveBeenCalledWith(`stream:${TENANT}:${WORKSPACE}:exec-shared`);
    const request = hub.fetch.mock.calls[0]?.[0] as unknown as Request;
    expect(request.headers.get("x-tenant-id")).toBe(TENANT);
    expect(request.headers.get("x-workspace-id")).toBe(WORKSPACE);
    expect(fetch.mock.calls[0][0].headers.get("x-service-secret")).toBe(SERVICE_SECRET);
    expect(fetch.mock.calls[0][0].headers.get("x-tenant-id")).toBe(TENANT);
  });

  it("uses the cache link written by real governed execution, and denies a different owner", async () => {
    const { env, authority, kv, hub } = await routeFixture();
    kv.data.clear();
    const pending: Promise<unknown>[] = [];
    const connector = new ConnectorStub();
    const executed = await app.request(
      "/execute",
      {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(commandBody(authority.command)),
      },
      { ...env, APPROVAL_SIGNING_SECRET, CONNECTOR: connector } as never,
      {
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
        passThroughOnException() {},
        props: {},
      } as never
    );
    expect(executed.status).toBe(200);
    const body = (await executed.json()) as { execution_id: string };
    await Promise.all(pending);
    expect(connector.dispatches).toHaveLength(1);
    expect(JSON.parse(kv.data.get(`execution:${TENANT}:${body.execution_id}`)!)).toMatchObject({
      execution_id: body.execution_id,
      execution_plan_id: authority.plan.id,
    });
    const owner = await app.request(`/stream/${body.execution_id}`, { headers }, env as never);
    expect(owner.status).toBe(200);
    const other = await app.request(
      `/stream/${body.execution_id}`,
      { headers: { ...headers, "x-user-id": "other-user" } },
      env as never
    );
    expect(other.status).toBe(404);
    expect(hub.get).toHaveBeenCalledTimes(1);
  });

  it("keeps equal execution IDs separate across verified tenant plans", async () => {
    const { env, hub, kv, govern, authority } = await routeFixture();
    const otherTenant = "ten_other";
    const otherPlan = { ...authority.plan, tenantId: otherTenant };
    govern.add({ plan: otherPlan, decision: { ...authority.decision, tenantId: otherTenant } });
    kv.data.set(
      `execution:${otherTenant}:${scope.executionId}`,
      JSON.stringify({ execution_id: scope.executionId, execution_plan_id: otherPlan.id })
    );
    expect((await streamRequest(env)).status).toBe(200);
    expect((await streamRequest(env, { "x-tenant-id": otherTenant })).status).toBe(200);
    expect(hub.idFromName.mock.calls.map((call) => call[0])).toEqual([
      `stream:${TENANT}:${WORKSPACE}:exec-shared`,
      `stream:${otherTenant}:${WORKSPACE}:exec-shared`,
    ]);
  });
});

function realHub() {
  const kv = memoryKV();
  const hubs = new Map<string, StreamHubDO>();
  const pending: Promise<unknown>[] = [];
  const namespace = {
    idFromName: (name: string) => ({ toString: () => name }),
    get(id: { toString(): string }) {
      const key = id.toString();
      let hub = hubs.get(key);
      if (!hub) {
        hub = new StreamHubDO(
          {
            id,
            waitUntil: (promise: Promise<unknown>) => {
              pending.push(promise.catch(() => undefined));
            },
          } as never,
          env
        );
        hubs.set(key, hub);
      }
      return { fetch: (request: Request) => hub!.fetch(request) };
    },
  };
  const env = { STREAM_HUB: namespace, EXECUTION_META: kv } as unknown as StreamEnv;
  return { env, namespace, kv, pending };
}

function statusEvent(executionId: string, tenant: string) {
  return {
    event: "status" as const,
    taskId: executionId,
    timestamp: new Date().toISOString(),
    data: { tenant, status: "submitted" },
  };
}

async function readText(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const result = await reader.read();
  return new TextDecoder().decode(result.value);
}

describe("Hermes private stream scope isolation", () => {
  it("isolates live broadcasts and cached status for equal IDs across tenants and workspaces", async () => {
    const { env, kv } = realHub();
    const scopes = [
      scope,
      { ...scope, tenantId: "ten_other" },
      { ...scope, workspaceId: "wsp_other" },
    ];
    kv.data.set("stream-status:exec-shared", JSON.stringify({ secret: "legacy-global-status" }));
    const readers = await Promise.all(
      scopes.map(async (item) => (await createSSEResponse(item, env)).body!.getReader())
    );
    try {
      for (const reader of readers) expect(await readText(reader)).toBe(":ok\n\n");
      for (let i = 0; i < scopes.length; i++) {
        const event = statusEvent(scope.executionId, `only-${i}`);
        const [, message] = await Promise.all([
          broadcastEvent(scopes[i], event, env),
          readText(readers[i]),
        ]);
        expect(message).toContain(`only-${i}`);
        expect(message).not.toContain("legacy-global-status");
        expect(
          kv.data.get(`stream-status:${scopes[i].tenantId}:${scopes[i].workspaceId}:exec-shared`)
        ).toBe(JSON.stringify(event.data));
      }
    } finally {
      await Promise.all(readers.map((reader) => reader.cancel()));
    }
    // Resuming another tenant reads only its scoped status, never the old global cache.
    const resumed = (await createSSEResponse(scopes[1], env)).body!.getReader();
    try {
      expect(await readText(resumed)).toBe(":ok\n\n");
      const message = await readText(resumed);
      expect(message).toContain("only-1");
      expect(message).not.toContain("only-0");
    } finally {
      await resumed.cancel();
    }
  });

  it("rejects a cross-scope request even when the wrong DO is selected internally", async () => {
    const { env, namespace, kv } = realHub();
    const stub = namespace.get(namespace.idFromName(`stream:${TENANT}:${WORKSPACE}:exec-shared`));
    const res = await stub.fetch(
      new Request("http://internal/stream/exec-shared/broadcast", {
        method: "POST",
        headers: { "x-tenant-id": "ten_other", "x-workspace-id": WORKSPACE },
        body: JSON.stringify(statusEvent(scope.executionId, "forged")),
      })
    );
    expect(res.status).toBe(403);
    expect(kv.put).not.toHaveBeenCalled();
    await expect(
      broadcastEvent(scope, statusEvent("wrong-execution", "wrong"), env)
    ).rejects.toThrow("scope mismatch");
  });

  it("uses collision-free scope segments and requires scope for every producer", async () => {
    const hub = recordingHub();
    const env = { STREAM_HUB: hub } as unknown as StreamEnv;
    await createSSEResponse({ tenantId: "a:b", workspaceId: "c", executionId: "d" }, env);
    await createSSEResponse({ tenantId: "a", workspaceId: "b:c", executionId: "d" }, env);
    expect(hub.idFromName.mock.calls.map((call) => call[0])).toEqual([
      "stream:a%3Ab:c:d",
      "stream:a:b%3Ac:d",
    ]);
    const task = {
      taskId: scope.executionId,
      tenantId: TENANT,
      workspaceId: WORKSPACE,
      lineage: { trace: [] },
    } as unknown as ExecutionTask;
    await emitStatus(task, env);
    await emitOutcome(task, env);
    await emitLog(scope, "scoped log", "info", env);
    expect(hub.idFromName.mock.calls.slice(2).map((call) => call[0])).toEqual(
      Array(3).fill(`stream:${TENANT}:${WORKSPACE}:exec-shared`)
    );
    await expect(emitStatus({ ...task, tenantId: "" }, env)).rejects.toThrow("scope is required");
  });

  it("propagates a rejected event instead of claiming broadcast success", async () => {
    const hub = recordingHub();
    hub.fetch.mockImplementation(async () => new Response(null, { status: 403 }));
    await expect(
      broadcastEvent(scope, statusEvent(scope.executionId, TENANT), {
        STREAM_HUB: hub,
      } as unknown as StreamEnv)
    ).rejects.toThrow("rejected the event");
  });
});

describe("Hermes workflow ownership is required before activation", () => {
  it.each([
    [
      "POST",
      "/workflows",
      { workflow: { id: "same-workflow", active: true, nodes: [], connections: {} } },
    ],
    ["PATCH", "/workflows/same-workflow/active", { active: true }],
    [
      "POST",
      "/orchestrate",
      {
        workflow_id: "same-workflow",
        nodes: [{ id: "read", type: "spine.read", name: "Read", parameters: {} }],
        edges: [],
        trigger: { type: "manual" },
      },
    ],
  ] as const)(
    "fails closed for %s %s without touching tenantless storage or services",
    async (method, path, body) => {
      const kv = memoryKV();
      const fetch = vi.fn(async () => Response.json({ secret: "another tenant" }));
      for (const tenant of [TENANT, "ten_other"]) {
        const res = await app.request(
          path,
          {
            method,
            headers: { ...headers, "x-tenant-id": tenant, "content-type": "application/json" },
            body: JSON.stringify(body),
          },
          { SERVICE_SECRET, EXECUTION_META: kv, SPINE: { fetch }, WORKFLOW: { fetch } } as never
        );
        expect(res.status).toBe(503);
        expect(await res.json()).toMatchObject({ code: "WORKFLOW_AUTHORITY_UNAVAILABLE" });
      }
      expect(kv.put).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    }
  );
});
