import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import worker, { type Env, type SignalMessage } from "./index";
import { SignalStore } from "./store";
import { SignalHandler } from "./handlers";
import { ReplayEngine } from "./replay";
import { SignalDeliveryStore, deliveryIdempotencyKey } from "./delivery-store";
import { authorizedSubscriberEndpoint } from "./request-authority";
import {
  assembleSpineContext,
  type FabricBindings,
} from "../../../services/mcp-gateway/src/fabric/context";

const SECRET = "synthetic-test-service-assertion";
const ENDPOINT = "https://events.example.com/signals";
const POLICY = JSON.stringify({ receiver: ENDPOINT });
function makeD1(db: DatabaseSync, queries: string[]): D1Database {
  return {
    prepare(sql: string) {
      queries.push(sql);
      let values: SQLInputValue[] = [];
      const query = {
        bind(...args: unknown[]) {
          values = args.map((value) =>
            typeof value === "boolean" ? Number(value) : value
          ) as SQLInputValue[];
          return query;
        },
        async first() {
          return db.prepare(sql).get(...values) ?? null;
        },
        async all() {
          return { results: db.prepare(sql).all(...values), success: true };
        },
        async run() {
          return { success: true, meta: db.prepare(sql).run(...values) };
        },
      };
      return query;
    },
    async batch(statements: Array<{ run(): Promise<unknown> }>) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
}
const event = (tenant: string, id = `event-${tenant}`): SignalMessage => ({
  id,
  tenant_id: tenant,
  signal_type: "work.updated",
  source_service: "pipeline",
  event_name: "updated",
  event_data: {},
  timestamp: Date.now(),
});
describe("Signals routed service and tenant authority with real SQLite schema", () => {
  let db: DatabaseSync, env: Env, queries: string[];
  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../migrations/0001_init_signals.sql", import.meta.url), "utf8"));
    db.exec(
      readFileSync(
        new URL("../migrations/0002_signal_delivery_receipts.sql", import.meta.url),
        "utf8"
      )
    );
    queries = [];
    env = {
      SIGNALS_DB: makeD1(db, queries),
      SERVICE_SECRET: SECRET,
      SIGNAL_SUBSCRIBER_ENDPOINTS: POLICY,
      SIGNAL_QUEUE: {
        send: vi.fn().mockResolvedValue(undefined),
      } as unknown as Queue<SignalMessage>,
      PIPELINE: {
        fetch: vi.fn().mockResolvedValue(Response.json({ success: true })),
      } as unknown as Fetcher,
    };
    await new SignalStore(env.SIGNALS_DB).emit(event("tenant-a"));
    await new SignalStore(env.SIGNALS_DB).emit(event("tenant-b"));
    queries.length = 0;
  });
  afterEach(() => {
    db.close();
    vi.unstubAllGlobals();
  });
  function call(
    path: string,
    options: {
      tenant?: string;
      secret?: string;
      body?: unknown;
      headers?: Record<string, string>;
    } = {}
  ) {
    return worker.fetch(
      new Request(`https://signals.test${path}`, {
        method: options.body === undefined ? "GET" : "POST",
        headers: {
          "x-tenant-id": options.tenant ?? "tenant-a",
          "x-service-secret": options.secret ?? SECRET,
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      }),
      env,
      {} as ExecutionContext
    );
  }
  describe("MCP degraded context to Signals service authority", () => {
    const principal = {
      userId: "user-a",
      tenantId: "tenant-a",
      profile: "external" as const,
      roles: ["member"],
      permissions: ["signals:read"],
      allowedDomains: [],
      allowedConnectors: [],
      connectedConnectors: [],
      authMethod: "oauth" as const,
      requestId: "mcp-context-request",
    };
    function signalsBinding(transform?: (request: Request) => Request) {
      return {
        fetch: vi.fn(async (request: Request) =>
          worker.fetch(transform ? transform(request) : request, env, {} as ExecutionContext)
        ),
      };
    }
    for (const canonical of ["unbound", "unavailable"] as const)
      it(`includes only principal-owned tenant signals when canonical context is ${canonical}`, async () => {
        const SIGNALS = signalsBinding();
        const canonicalFetch = vi.fn(async () => new Response(null, { status: 503 }));
        const bindings: FabricBindings = {
          SIGNALS,
          GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
          ...(canonical === "unavailable"
            ? {
                CONTEXT_FETCH: { fetch: canonicalFetch },
                CONTEXT_FETCH_ASSERTION_SECRET: "synthetic-context-assertion",
              }
            : {}),
        };
        const bundle = await assembleSpineContext(principal, {}, bindings);
        expect(bundle.degraded).toBe(true);
        expect(bundle.tenantId).toBe(principal.tenantId);
        expect(bundle.signals).toMatchObject({ signals: [{ id: "event-tenant-a" }] });
        expect((bundle.signals as { signals: SignalMessage[] }).signals).toHaveLength(1);
        expect(SIGNALS.fetch).toHaveBeenCalledOnce();
        const forwarded = SIGNALS.fetch.mock.calls[0][0];
        expect(forwarded.headers.get("x-service-secret")).toBe(SECRET);
        expect(forwarded.headers.get("x-tenant-id")).toBe(principal.tenantId);
        expect(forwarded.headers.get("x-user-id")).toBe(principal.userId);
        expect(new URL(forwarded.url).searchParams.get("tenant_id")).toBe(principal.tenantId);
        expect((await SIGNALS.fetch.mock.results[0].value).status).toBe(200);
        expect(canonicalFetch).toHaveBeenCalledTimes(canonical === "unavailable" ? 1 : 0);
      });
    for (const [secret, status] of [
      [undefined, 401],
      ["wrong", 403],
    ] as const)
      it(`keeps Signals guarded when the MCP credential is ${secret ? "wrong" : "missing"}`, async () => {
        const SIGNALS = signalsBinding();
        const bundle = await assembleSpineContext(
          principal,
          {},
          {
            SIGNALS,
            GATEWAY_CONNECTOR_AUTH_SECRET: secret,
          }
        );
        expect(bundle.degraded).toBe(true);
        expect(bundle).not.toHaveProperty("signals");
        expect((await SIGNALS.fetch.mock.results[0].value).status).toBe(status);
        expect(queries).toHaveLength(0);
      });
    it("cannot override principal tenant identity in the fan-out query", async () => {
      const SIGNALS = signalsBinding((request) => {
        const url = new URL(request.url);
        url.searchParams.set("tenant_id", "tenant-b");
        return new Request(url, request);
      });
      const bundle = await assembleSpineContext(
        principal,
        {},
        {
          SIGNALS,
          GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
        }
      );
      expect(bundle).not.toHaveProperty("signals");
      expect((await SIGNALS.fetch.mock.results[0].value).status).toBe(403);
      expect(queries).toHaveLength(0);
    });
    it("does not call Signals when canonical context succeeds", async () => {
      const SIGNALS = signalsBinding();
      const bundle = await assembleSpineContext(
        principal,
        {},
        {
          SIGNALS,
          GATEWAY_CONNECTOR_AUTH_SECRET: SECRET,
          CONTEXT_FETCH_ASSERTION_SECRET: "synthetic-context-assertion",
          CONTEXT_FETCH: { fetch: async () => Response.json({ contextId: "canonical-context" }) },
        }
      );
      expect(bundle).toEqual({ contextId: "canonical-context" });
      expect(SIGNALS.fetch).not.toHaveBeenCalled();
      expect(queries).toHaveLength(0);
    });
  });
  it("loads the exact committed schema and all operational tables", () => {
    expect(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all()
        .map((row) => row.name)
    ).toEqual([
      "replay_batches",
      "signal_deliveries",
      "signal_patterns",
      "signal_subscriptions",
      "signals",
    ]);
  });
  for (const [name, options, expected] of [
    ["missing secret", { secret: "" }, 401],
    ["invalid secret", { secret: "wrong" }, 403],
    ["missing tenant", { tenant: "" }, 400],
  ] as const)
    it(`${name} cannot touch D1 or Pipeline`, async () => {
      expect((await call("/signals/list", options)).status).toBe(expected);
      expect(queries).toHaveLength(0);
      expect(env.PIPELINE.fetch).not.toHaveBeenCalled();
    });
  it("missing configured authority fails closed; health remains public", async () => {
    env.SERVICE_SECRET = undefined;
    expect((await call("/signals/list")).status).toBe(503);
    expect((await call("/health", { secret: "" })).status).toBe(200);
    expect(queries).toHaveLength(0);
  });
  it("lists only the trusted tenant without requiring a query tenant", async () => {
    const result = (await (await call("/signals/list")).json()) as { signals: SignalMessage[] };
    expect(result.signals.map((row) => row.id)).toEqual(["event-tenant-a"]);
  });
  for (const path of [
    "/signals/list?tenant_id=tenant-b",
    "/signals/list?tenant_id=tenant-a&tenant_id=tenant-b",
  ])
    it(`rejects conflicting query scope ${path}`, async () => {
      expect((await call(path)).status).toBe(403);
      expect(queries).toHaveLength(0);
    });
  it("denies cross-tenant signal and replay IDs with tenant-bound SQL", async () => {
    const batch = await new ReplayEngine(env.SIGNALS_DB, env.SIGNAL_QUEUE).createBatch({
      tenant_id: "tenant-b",
    });
    expect((await call("/signals/event-tenant-b")).status).toBe(404);
    expect((await call(`/signals/replay/${batch.id}`)).status).toBe(404);
    expect((await call("/signals/event-tenant-a")).status).toBe(200);
  });
  for (const [path, body] of [
    ["/signals", event("tenant-b")],
    ["/signals/evaluate", { tenantId: "tenant-b" }],
    ["/signals/replay", { tenant_id: "tenant-b" }],
    ["/signals/subscribe", { tenant_id: "tenant-b", service: "receiver", handler_url: ENDPOINT }],
    ["/signals", { ...event("tenant-a"), canonical_signal: { tenant_id: "tenant-b" } }],
  ])
    it(`rejects conflicting body scope at ${path}`, async () => {
      expect((await call(String(path), { body })).status).toBe(403);
      expect(queries).toHaveLength(0);
      expect(env.PIPELINE.fetch).not.toHaveBeenCalled();
      expect(env.SIGNAL_QUEUE.send).not.toHaveBeenCalled();
    });
  it("rejects an incomplete envelope before pipeline or queue writes", async () => {
    const incomplete = { ...event("tenant-a"), source_service: "", id: "" };
    delete (incomplete as { event_data?: unknown }).event_data;
    expect((await call("/signals", { body: incomplete })).status).toBe(400);
    expect(env.PIPELINE.fetch).not.toHaveBeenCalled();
    expect(env.SIGNAL_QUEUE.send).not.toHaveBeenCalled();
  });
  it("assigns an id before accepting a complete envelope", async () => {
    const body = { ...event("tenant-a") } as Partial<SignalMessage>;
    delete body.id;
    const response = await call("/signals", { body });
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { id: string };
    expect(payload.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(env.SIGNAL_QUEUE.send).toHaveBeenCalledWith(
      expect.objectContaining({
        id: payload.id,
        source_service: "pipeline",
        event_name: "updated",
        event_data: {},
      })
    );
  });
  it("canonical emit forwards the verified tenant/service assertion and queues only after success", async () => {
    expect((await call("/signals", { body: event("tenant-a", "new-event") })).status).toBe(201);
    const request = vi.mocked(env.PIPELINE.fetch).mock.calls[0][0] as Request;
    expect(request.headers.get("x-tenant-id")).toBe("tenant-a");
    expect(request.headers.get("x-service-secret")).toBe(SECRET);
    expect(env.SIGNAL_QUEUE.send).toHaveBeenCalledOnce();
  });
  it("permits only an exact service-owned subscriber endpoint", async () => {
    const body = {
      tenant_id: "tenant-a",
      service: "receiver",
      signal_type: "work.updated",
      handler_url: ENDPOINT,
    };
    expect(
      (
        await call("/signals/subscribe", {
          body: { ...body, handler_url: "https://attacker.example/collect" },
        })
      ).status
    ).toBe(403);
    expect((await call("/signals/subscribe", { body })).status).toBe(201);
    expect(db.prepare("SELECT tenant_id,handler_url FROM signal_subscriptions").all()).toEqual([
      { tenant_id: "tenant-a", handler_url: ENDPOINT },
    ]);
  });
  it("rechecks endpoint revocation before delivery and cannot follow redirects", async () => {
    const store = new SignalStore(env.SIGNALS_DB);
    await store.subscribe({
      tenant_id: "tenant-a",
      service: "receiver",
      signal_type: "work.updated",
      handler_url: ENDPOINT,
    });
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    env.SIGNAL_SUBSCRIBER_ENDPOINTS = undefined;
    await expect(new SignalHandler().processSignal(event("tenant-a"), env)).rejects.toThrow(
      "unacknowledged"
    );
    expect(fetchMock).not.toHaveBeenCalled();
    env.SIGNAL_SUBSCRIBER_ENDPOINTS = POLICY;
    await new SignalHandler().processSignal(event("tenant-a"), env);
    expect(fetchMock).toHaveBeenCalledWith(
      ENDPOINT,
      expect.objectContaining({ redirect: "manual", method: "POST" })
    );
  });
  it("tenant fences apply to replay execution and operational updates too", async () => {
    const replay = new ReplayEngine(env.SIGNALS_DB, env.SIGNAL_QUEUE);
    const batch = await replay.createBatch({ tenant_id: "tenant-b" });
    await expect(replay.executeReplay(batch.id, "tenant-a")).rejects.toThrow("not found");
    await new SignalStore(env.SIGNALS_DB).markProcessed("event-tenant-b", "tenant-a");
    expect(db.prepare("SELECT status FROM signals WHERE id='event-tenant-b'").get()?.status).toBe(
      "pending"
    );
    expect(env.SIGNAL_QUEUE.send).not.toHaveBeenCalled();
  });
  async function subscribe(service: string, endpoint: string) {
    return new SignalStore(env.SIGNALS_DB).subscribe({
      tenant_id: "tenant-a",
      service,
      signal_type: "work.updated",
      handler_url: endpoint,
    });
  }
  async function deliver(body: unknown) {
    const message = { body, ack: vi.fn(), retry: vi.fn() };
    await worker.queue(
      { messages: [message] } as unknown as MessageBatch<SignalMessage>,
      env,
      {} as ExecutionContext
    );
    return message;
  }
  it("retries a partial subscriber failure and skips durably acknowledged subscribers", async () => {
    const second = "https://second.example.com/signals";
    env.SIGNAL_SUBSCRIBER_ENDPOINTS = JSON.stringify({ receiver: ENDPOINT, second });
    await subscribe("receiver", ENDPOINT);
    await subscribe("second", second);
    let secondAttempts = 0;
    const fetchMock = vi
      .fn()
      .mockImplementation(
        async (url: string) =>
          new Response("", { status: url === second && ++secondAttempts === 1 ? 503 : 200 })
      );
    vi.stubGlobal("fetch", fetchMock);
    const first = await deliver(event("tenant-a"));
    expect(first.ack).not.toHaveBeenCalled();
    expect(first.retry).toHaveBeenCalledOnce();
    expect(db.prepare("SELECT status FROM signals WHERE id='event-tenant-a'").get()?.status).toBe(
      "pending"
    );
    const retried = await deliver(event("tenant-a"));
    expect(retried.ack).toHaveBeenCalledOnce();
    expect(retried.retry).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.filter((call) => call[0] === ENDPOINT)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter((call) => call[0] === second)).toHaveLength(2);
    const retriedHeaders = fetchMock.mock.calls
      .filter((call) => call[0] === second)
      .map((call) => call[1].headers["Idempotency-Key"]);
    expect(retriedHeaders[0]).toBe(retriedHeaders[1]);
    expect(db.prepare("SELECT status FROM signals WHERE id='event-tenant-a'").get()?.status).toBe(
      "processed"
    );
    await deliver(event("tenant-a"));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(db.prepare("SELECT total_processed FROM signal_subscriptions").all()).toEqual([
      { total_processed: 1 },
      { total_processed: 1 },
    ]);
  });
  it("concurrent messages cannot dispatch the same subscriber twice", async () => {
    await subscribe("receiver", ENDPOINT);
    let finish: (() => void) | undefined;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(new Response(""));
        })
    );
    vi.stubGlobal("fetch", fetchMock);
    const first = deliver(event("tenant-a"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const second = await deliver(event("tenant-a"));
    expect(second.retry).toHaveBeenCalledOnce();
    expect(second.ack).not.toHaveBeenCalled();
    finish!();
    expect((await first).ack).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it("an expired crash lease is reclaimed with a stable idempotency key", async () => {
    const subscription = await subscribe("receiver", ENDPOINT);
    const receipts = new SignalDeliveryStore(env.SIGNALS_DB);
    const first = await receipts.claim("tenant-a", subscription.id, "event-tenant-a", ENDPOINT);
    await expect(
      receipts.claim("tenant-a", subscription.id, "event-tenant-a", ENDPOINT)
    ).rejects.toThrow("in progress");
    db.prepare("UPDATE signal_deliveries SET lease_expires_at=0").run();
    const second = await receipts.claim("tenant-a", subscription.id, "event-tenant-a", ENDPOINT);
    expect(second).not.toBe(first);
    await expect(
      receipts.acknowledge("tenant-a", subscription.id, "event-tenant-a", first!)
    ).rejects.toThrow("claim was lost");
    await receipts.acknowledge("tenant-a", subscription.id, "event-tenant-a", second!);
    expect(
      await receipts.claim("tenant-a", subscription.id, "event-tenant-a", ENDPOINT)
    ).toBeNull();
    expect(await deliveryIdempotencyKey("tenant-a", subscription.id, "event-tenant-a")).not.toBe(
      await deliveryIdempotencyKey("tenant-b", subscription.id, "event-tenant-a")
    );
  });
  it("ambiguous acknowledgement storage failure retries with the same receiver key", async () => {
    await subscribe("receiver", ENDPOINT);
    const batch = env.SIGNALS_DB.batch.bind(env.SIGNALS_DB);
    env.SIGNALS_DB.batch = vi
      .fn()
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockImplementation(batch);
    const fetchMock = vi.fn().mockResolvedValue(new Response(""));
    vi.stubGlobal("fetch", fetchMock);
    expect((await deliver(event("tenant-a"))).retry).toHaveBeenCalledOnce();
    expect((await deliver(event("tenant-a"))).ack).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBe(
      fetchMock.mock.calls[1][1].headers["Idempotency-Key"]
    );
  });
  it("a reused event ID cannot overwrite or dispatch changed event content", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const message = await deliver({ ...event("tenant-a"), event_data: { changed: true } });
    expect(message.retry).toHaveBeenCalledOnce();
    expect(message.ack).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("goal remeasurement provider failure retries instead of acknowledging success", async () => {
    vi.mocked(env.PIPELINE.fetch).mockResolvedValue(new Response("unavailable", { status: 503 }));
    const failed = await deliver({
      event_type: "goal_remeasurement_requested",
      tenantId: "tenant-a",
    });
    expect(failed.retry).toHaveBeenCalledOnce();
    expect(failed.ack).not.toHaveBeenCalled();
    vi.mocked(env.PIPELINE.fetch).mockResolvedValue(Response.json({ success: true }));
    expect(
      (await deliver({ event_type: "goal_remeasurement_requested", tenantId: "tenant-a" })).ack
    ).toHaveBeenCalledOnce();
  });
});
for (const endpoint of [
  "http://example.com/events",
  "https://127.0.0.1/events",
  "https://[::1]/events",
  "https://worker.internal/events",
  "https://user:pass@example.com/events",
  "https://events.example.com/events#fragment",
  "https://events.example.com:8443/events",
])
  it(`refuses unsafe configured destination ${endpoint}`, () => {
    expect(
      authorizedSubscriberEndpoint("receiver", endpoint, JSON.stringify({ receiver: endpoint }))
    ).toBeNull();
  });
