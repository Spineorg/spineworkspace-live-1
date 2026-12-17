import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import worker, { SyncSchedulerDO } from "./index";
import { routeInitialData } from "../../gateway/src/initial-data";
const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.useRealTimers();
});
function fixture() {
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  sql.exec(`CREATE TABLE tenant_connections(id TEXT PRIMARY KEY, tenant_id TEXT, workspace_id TEXT, provider TEXT, connector_id TEXT, connection_type TEXT, authorization_status TEXT, status TEXT, granted_scopes TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO tenant_connections VALUES('nango:hubspot:tenant-a','tenant-a','workspace-a','hubspot','hubspot','oauth2','active','healthy','[]','created','revision-1');
    CREATE TABLE tenant_spine_config(tenant_id TEXT,connector_configs TEXT,allowed_entity_types TEXT);
    INSERT INTO tenant_spine_config VALUES('tenant-a','{}','["account"]');`);
  sql.exec(
    readFileSync(new URL("../d1_migrations/0001_sync_checkpoints.sql", import.meta.url), "utf8")
  );
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          values = args;
          return this;
        },
        async run() {
          const result = sql.prepare(query).run(...(values as never[]));
          return { success: true, meta: { changes: Number(result.changes) } };
        },
        async all() {
          return { results: sql.prepare(query).all(...(values as never[])) };
        },
        async first() {
          return sql.prepare(query).get(...(values as never[])) || null;
        },
      };
    },
  };
  const kv = new Map<string, string>(),
    durable = new Map<string, unknown>();
  let alarm: number | null = Date.now() + 3600_000;
  const storage = {
    get: async (key: string) => structuredClone(durable.get(key)),
    put: async (key: string, value: unknown) => {
      durable.set(key, structuredClone(value));
    },
    delete: async (key: string) => durable.delete(key),
    list: async ({ prefix, limit = 100 }: { prefix: string; limit?: number }) =>
      new Map([...durable].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
    getAlarm: async () => alarm,
    setAlarm: async (value: number) => {
      alarm = value;
    },
    transaction: async (fn: (s: unknown) => Promise<unknown>) => fn(storage),
  };
  const queue: Array<Parameters<typeof worker.queue>[0]["messages"][number]["body"]> = [];
  const send = vi.fn().mockImplementation(async (job) => {
    queue.push(structuredClone(job));
  });
  const loader = vi.fn().mockImplementation(async () => Response.json({ synced: 1, queued: 1 }));
  const env = {
    DB: db,
    SYNC_QUEUE: { send },
    CONNECTOR: { fetch: loader },
    CONNECTOR_STATUS: {
      get: async (key: string) => kv.get(key) || null,
      put: async (key: string, value: string) => {
        kv.set(key, value);
      },
      list: async ({ prefix }: { prefix: string }) => ({
        keys: [...kv.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
      }),
    },
  } as unknown as Parameters<typeof worker.queue>[1];
  let scheduler = new SyncSchedulerDO({ storage } as unknown as DurableObjectState, env);
  env.SYNC_SCHEDULER = {
    idFromName: () => "global",
    get: () => ({ fetch: (request: Request) => scheduler.fetch(request) }),
  } as unknown as DurableObjectNamespace;
  const gatewayEnv = {
    DB: db,
    CONNECTOR_SYNC: { fetch: (request: Request) => worker.fetch(request, env) },
  } as unknown as Parameters<typeof routeInitialData>[1];
  const start = (tenantId = "tenant-a", workspaceId = "workspace-a", body = "{}") =>
    routeInitialData(
      new Request("https://gateway/api/v1/workspace/initial-data", { method: "POST", body }),
      gatewayEnv,
      { tenantId, workspaceId, userId: "user-a" }
    );
  const consume = async () => {
    const job = queue.shift()!;
    const ack = vi.fn(),
      retry = vi.fn();
    await worker.queue(
      { messages: [{ body: job, ack, retry }] } as unknown as Parameters<typeof worker.queue>[0],
      env
    );
    expect(retry).not.toHaveBeenCalled();
    return job;
  };
  return {
    sql,
    kv,
    durable,
    queue,
    send,
    loader,
    env,
    start,
    consume,
    alarm: () => alarm,
    restart: () => {
      scheduler = new SyncSchedulerDO({ storage } as unknown as DurableObjectState, env);
    },
    sweep: () => scheduler.alarm(),
    state: () => JSON.parse(kv.get("sync:tenant-a:hubspot") || "{}"),
  };
}
it("verified entry admits one creamy run, then schedules full sync 12 hours later", async () => {
  const f = fixture();
  const first = await Promise.all([f.start(), f.start()]);
  const a = await first[0].json(),
    b = await first[1].json();
  expect(a.providers[0].jobId).toBe(b.providers[0].jobId);
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.alarm()!).toBeLessThan(Date.now() + 61_000);
  const initial = await f.consume();
  expect(initial).toMatchObject({
    phase: "creamy",
    connection_id: "nango:hubspot:tenant-a",
    workspace_id: "workspace-a",
  });
  expect(f.state().last_creamy_at).toBeTruthy();
  expect(f.state().last_full_sync_at).toBeUndefined();
  const body = await f.loader.mock.calls[0][0].json();
  expect(body).toMatchObject({
    connection_id: initial.connection_id,
    workspace_id: "workspace-a",
    phase: "creamy",
  });
  f.restart();
  await f.start();
  expect(f.send).toHaveBeenCalledTimes(1);
  const creamyAt = Date.parse(f.state().last_creamy_at);
  await f.sweep();
  expect(f.queue).toHaveLength(0);
  vi.useFakeTimers();
  vi.setSystemTime(creamyAt + 12 * 60 * 60 * 1000 + 60_000);
  await f.sweep();
  expect(f.queue[0]).toMatchObject({
    phase: "full",
    connection_id: initial.connection_id,
    workspace_id: "workspace-a",
  });
  await f.consume();
  expect(f.state().last_full_sync_at).toBeTruthy();
  f.kv.delete(`sync-completed:tenant-a:hubspot:${initial.job_id}`);
  await f.start();
  expect(f.send).toHaveBeenCalledTimes(2);
});
it("rebuilds an admitted run after its KV status expires", async () => {
  const f = fixture();
  const first = await (await f.start()).json();
  const jobId = first.providers[0].jobId as string;
  f.kv.delete("sync:tenant-a:hubspot");
  f.kv.delete(`sync-completed:tenant-a:hubspot:${jobId}`);
  const again = await (await f.start()).json();
  expect(again.providers[0].jobId).toBe(jobId);
  expect(f.send).toHaveBeenCalledTimes(2);
  await f.consume();
  expect(f.state().status).toBeTruthy();
});
it("recovers a failed queue delivery after object restart without a new run ID", async () => {
  const f = fixture();
  f.send.mockRejectedValueOnce(new Error("queue unavailable"));
  const first = await (await f.start()).json();
  f.restart();
  await f.sweep();
  expect(f.queue[0].job_id).toBe(first.providers[0].jobId);
  expect(f.state().activeExtractedCount).toBe(0);
});
it("does not execute revoked connections and re-admits only after a new authorization revision", async () => {
  const f = fixture();
  await f.start();
  f.sql.exec("UPDATE tenant_connections SET authorization_status='revoked'");
  await f.consume();
  expect(f.loader).not.toHaveBeenCalled();
  expect(f.state().status).toBe("needs_reauth");
  f.sql.exec(
    "UPDATE tenant_connections SET authorization_status='active', updated_at='revision-2'"
  );
  const response = await (await f.start()).json();
  expect(response.providers[0].state).toBe("started");
  expect(f.queue).toHaveLength(1);
  await f.consume();
  expect(f.loader).toHaveBeenCalledOnce();
});
it("never dispatches foreign-workspace, foreign-tenant, host-owned or ambiguous credential mappings", async () => {
  const f = fixture();
  expect((await (await f.start("tenant-a", "foreign-workspace")).json()).providers).toEqual([]);
  expect((await (await f.start("foreign-tenant")).json()).providers).toEqual([]);
  f.sql.exec("UPDATE tenant_connections SET id='managed:host:hubspot',connector_id='managed:host'");
  expect((await (await f.start()).json()).providers[0].state).toBe("awaiting_host_data");
  expect(f.send).not.toHaveBeenCalled();
  expect((await f.start("tenant-a", "workspace-a", '{"tenantId":"forged"}')).status).toBe(400);
});
