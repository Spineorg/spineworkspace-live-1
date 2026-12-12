import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  developerReadOperations,
  handleDeveloperConsole,
  type DeveloperAuthority,
  type DeveloperConsoleDeps,
} from "./developer-console";
import {
  approvedWebhookUrl,
  drainDeveloperDeliveries,
  sha256,
  webhookSignature,
} from "./developer-delivery";

const scope: DeveloperAuthority = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "admin-a",
  membershipRole: "admin",
  productSessionVerified: true,
};
const signingSecret = "fixture-receiver-secret-with-no-live-authority";
const key = btoa("f".repeat(32));
const origin = "https://hooks.example.com";
let sql: DatabaseSync,
  db: D1Database,
  deps: DeveloperConsoleDeps,
  dispatch: ReturnType<typeof vi.fn>,
  send: ReturnType<typeof vi.fn>;
function database(migrate = true) {
  sql = new DatabaseSync(":memory:");
  if (migrate)
    sql.exec(
      readFileSync(
        new NodeURL("../../../sql-migrations/d1/037_developer_console.sql", import.meta.url),
        "utf8"
      )
    );
  let tail: Promise<unknown> = Promise.resolve();
  return {
    prepare(query: string) {
      let values: SQLInputValue[] = [];
      const compiled = () => {
        const statement = sql.prepare(query);
        statement.setAllowBareNamedParameters(true);
        return statement;
      };
      const argumentsFor = () =>
        query.includes("?1")
          ? [Object.fromEntries(values.map((value, index) => [String(index + 1), value]))]
          : values;
      const statement = {
        bind(...args: SQLInputValue[]) {
          values = args;
          return statement;
        },
        async first() {
          return compiled().get(...(argumentsFor() as SQLInputValue[])) ?? null;
        },
        async all() {
          return { success: true, results: compiled().all(...(argumentsFor() as SQLInputValue[])) };
        },
        async run() {
          return {
            success: true,
            meta: {
              changes: Number(compiled().run(...(argumentsFor() as SQLInputValue[])).changes),
            },
          };
        },
      };
      return statement;
    },
    batch(statements: { run(): Promise<unknown> }[]) {
      const task = tail.then(async () => {
        sql.exec("BEGIN");
        try {
          const result = [];
          for (const statement of statements) result.push(await statement.run());
          sql.exec("COMMIT");
          return result;
        } catch (error) {
          sql.exec("ROLLBACK");
          throw error;
        }
      });
      tail = task.catch(() => {});
      return task;
    },
  } as unknown as D1Database;
}
async function acknowledged(request: Request) {
  const body = await request.text(),
    event = JSON.parse(body) as { id: string };
  const deliveryId = request.headers.get("x-spine-delivery-id")!;
  const timestamp = request.headers.get("x-spine-timestamp")!;
  expect(request.headers.get("x-spine-signature")).toBe(
    `v1=${await webhookSignature(signingSecret, `${timestamp}.${deliveryId}.${body}`)}`
  );
  expect(request.headers.get("authorization")).toBeNull();
  expect(request.headers.get("cookie")).toBeNull();
  expect(request.redirect).toBe("manual");
  const receipt = JSON.stringify({
    deliveryId,
    eventId: event.id,
    payloadSha256: await sha256(body),
    accepted: true,
  });
  return new Response(receipt, {
    headers: { "x-spine-receipt-signature": await webhookSignature(signingSecret, receipt) },
  });
}
function request(
  path = "",
  method = "GET",
  body?: unknown,
  changed: Partial<DeveloperAuthority> = {},
  headers: Record<string, string> = {}
) {
  const selected = { ...scope, ...changed };
  return handleDeveloperConsole(
    new Request(`https://gateway.example.com/api/v1/developers${path}`, {
      method,
      headers: {
        authorization: "Bearer fixture-authority",
        "x-expected-workspace-id": selected.workspaceId,
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    selected,
    deps
  );
}
async function json(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}
async function create() {
  const response = await request("/webhooks", "POST", {
    name: "Fixture receiver",
    url: origin + "/events",
    signingSecret,
    requestKey: crypto.randomUUID(),
  });
  expect(response.status).toBe(201);
  return (await json(response)).webhook as { id: string; revision: number; state: string };
}
async function activate(hook: { id: string; revision: number }) {
  const response = await request(`/webhooks/${hook.id}`, "PATCH", {
    revision: hook.revision,
    state: "active",
  });
  expect(response.status).toBe(200);
  return (await json(response)).webhook as { id: string; revision: number; state: string };
}
const check = (requestKey = crypto.randomUUID()) =>
  request("/checks", "POST", { operationId: "session_actor", requestKey });
const deliveries = () =>
  sql.prepare("SELECT * FROM developer_delivery_outbox ORDER BY created_at,id").all() as Array<
    Record<string, unknown>
  >;
beforeEach(() => {
  db = database();
  dispatch = vi.fn<(request: Request) => Promise<Response>>(async () =>
    Response.json({
      actor_id: scope.actorId,
      tenant_id: scope.tenantId,
      workspace_id: scope.workspaceId,
      roles: ["admin"],
      secret: "must-not-leak",
    })
  );
  send = vi.fn<(request: Request) => Promise<Response>>((request) => acknowledged(request.clone()));
  deps = {
    DB: db,
    DEVELOPER_WEBHOOK_ENCRYPTION_KEY: key,
    DEVELOPER_WEBHOOK_ALLOWED_ORIGINS: origin,
    dispatchRead: dispatch,
    delivery: { dispatch: (selected, id) => drainDeveloperDeliveries(deps, send, selected, id) },
  };
});
afterEach(() => {
  sql.close();
  vi.restoreAllMocks();
});
describe("scoped developer checks and journal", () => {
  it("uses exact existing published read operations", () => {
    expect(developerReadOperations().map((item) => item.operationId)).toEqual([
      "session_actor",
      "workspace_discovery",
      "connector_catalog",
    ]);
  });
  it.each([{ membershipRole: "member" }, { productSessionVerified: false }, { workspaceId: "" }])(
    "denies unapproved authority before touching owners: %o",
    async (changed) => {
      expect((await request("", "GET", undefined, changed)).status).toBe(
        changed.membershipRole ? 403 : 401
      );
      expect(dispatch).not.toHaveBeenCalled();
    }
  );
  it("rejects stale workspace and query injection", async () => {
    expect(
      (await request("", "GET", undefined, {}, { "x-expected-workspace-id": "other" })).status
    ).toBe(409);
    expect((await request("?tenantId=other")).status).toBe(400);
  });
  it("does not become an arbitrary proxy", async () => {
    for (const body of [
      { operationId: "https://evil.com", requestKey: "r" },
      { operationId: "session_actor", requestKey: "r", url: "http://localhost" },
      { operationId: "session_actor", requestKey: "r", method: "POST" },
    ])
      expect((await request("/checks", "POST", body)).status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("records actual read result durably, redacts secrets, aggregates observed usage", async () => {
    const response = await check("stable-key");
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(JSON.stringify(body)).not.toContain("must-not-leak");
    expect((body.check as Record<string, unknown>).statusCode).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
    expect((dispatch.mock.calls[0][0] as Request).headers.get("x-tenant-id")).toBe(scope.tenantId);
    const snapshot = await json(await request());
    expect(snapshot.coverage).toBe("console_api_checks");
    expect(snapshot.usage).toMatchObject({ requests: 1, completed: 1, errors: 0 });
    expect(snapshot.requests).toHaveLength(1);
    const repeat = await json(await check("stable-key"));
    expect(repeat.replayed).toBe(true);
    expect(dispatch).toHaveBeenCalledOnce();
    expect(repeat.result).toBeNull();
    const other = await json(
      await request("", "GET", undefined, { tenantId: "other", workspaceId: "other" })
    );
    expect(other.requests).toEqual([]);
    expect(other.usage).toMatchObject({ requests: 0 });
  });
  it("records owner failure without inventing healthy data", async () => {
    dispatch.mockRejectedValue(new Error("private secret error"));
    const body = await json(await check());
    expect(body.check).toMatchObject({ state: "unavailable", statusCode: 503 });
    expect(JSON.stringify(body)).not.toContain("private secret");
    expect((await json(await request())).usage).toMatchObject({ requests: 1, errors: 1 });
  });
  it("fails closed if schema/binding is missing", async () => {
    deps.DB = undefined;
    expect((await request()).status).toBe(503);
    deps.DB = db;
    sql.exec("DROP TABLE developer_checks");
    expect((await request()).status).toBe(503);
  });
});
describe("durable webhook lifecycle and acknowledged delivery", () => {
  it.each([
    "http://hooks.example.com/events",
    "https://hooks.example.com.evil.com/events",
    "https://127.0.0.1/events",
    "https://2130706433/events",
    "https://[::1]/events",
    "https://user:password@hooks.example.com/events",
    "https://hooks.example.com/events?token=x",
    "https://hooks.example.com/events#fragment",
    "https://hooks.example.com:8443/events",
    "https://metadata.google.internal/events",
  ])("rejects unapproved or unsafe target %s", (value) => {
    expect(approvedWebhookUrl(value, origin)).toBeNull();
  });
  it("stores only encrypted secret and returns no signing material", async () => {
    const hook = await create();
    expect(hook.state).toBe("paused");
    const row = sql.prepare("SELECT * FROM developer_webhooks").get()!;
    expect(JSON.stringify(row)).not.toContain(signingSecret);
    expect(String(row.secret_ciphertext)).toContain('"v":1');
    const snapshot = await json(await request());
    expect(JSON.stringify(snapshot)).not.toContain("secret_ciphertext");
    expect(JSON.stringify(snapshot)).not.toContain(signingSecret);
  });
  it("does not dispatch inactive endpoints; exact activation causes real check event and verified receiver receipt", async () => {
    const hook = await create();
    await check();
    expect(deliveries()).toHaveLength(0);
    await activate(hook);
    await check("active-event");
    expect(send).toHaveBeenCalledOnce();
    expect(deliveries()[0]).toMatchObject({ state: "delivered", attempts: 1 });
    expect(sql.prepare("SELECT outcome FROM developer_delivery_attempts").get()).toMatchObject({
      outcome: "acknowledged",
    });
    const body = await json(await request());
    expect((body.deliveries as Array<Record<string, unknown>>)[0]).toMatchObject({
      receiptVerified: true,
      state: "delivered",
    });
    await drainDeveloperDeliveries(deps, send, scope);
    await check("active-event");
    expect(send).toHaveBeenCalledOnce();
  });
  it("isolates endpoint mutations/readbacks and rejects stale revisions", async () => {
    const hook = await create();
    expect(
      (
        await request(
          `/webhooks/${hook.id}`,
          "PATCH",
          { revision: 1, state: "active" },
          { tenantId: "other", workspaceId: "other" }
        )
      ).status
    ).toBe(404);
    await activate(hook);
    expect(
      (await request(`/webhooks/${hook.id}`, "PATCH", { revision: 1, state: "paused" })).status
    ).toBe(409);
  });
  it("pause holds already queued events and resume releases them; revoke is final", async () => {
    const active = await activate(await create());
    deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
    await check();
    expect(deliveries()[0].state).toBe("queued");
    const paused = await json(
      await request(`/webhooks/${active.id}`, "PATCH", {
        revision: active.revision,
        state: "paused",
      })
    );
    expect(deliveries()[0].state).toBe("held");
    await drainDeveloperDeliveries(deps, send, scope);
    expect(send).not.toHaveBeenCalled();
    const resumed = await activate(paused.webhook as { id: string; revision: number });
    expect(deliveries()[0].state).toBe("queued");
    await drainDeveloperDeliveries(deps, send, scope);
    expect(send).toHaveBeenCalledOnce();
    expect(
      (
        await request(`/webhooks/${resumed.id}`, "PATCH", {
          revision: resumed.revision,
          state: "revoked",
        })
      ).status
    ).toBe(200);
    expect(
      (
        await request(`/webhooks/${resumed.id}`, "PATCH", {
          revision: resumed.revision + 1,
          state: "active",
        })
      ).status
    ).toBe(409);
    await check();
    expect(send).toHaveBeenCalledOnce();
  });
  it("200 alone never proves acknowledged delivery; retry reuses stable ID and body", async () => {
    await activate(await create());
    send.mockResolvedValueOnce(Response.json({ ok: true }));
    await check();
    const first = deliveries()[0];
    expect(first).toMatchObject({ state: "retry", attempts: 1, receipt_json: null });
    const firstRequest = send.mock.calls[0][0] as Request;
    const firstBody = await firstRequest.clone().text();
    const retry = await request(`/deliveries/${first.id}/retry`, "POST", {});
    expect(retry.status).toBe(200);
    expect(deliveries()[0]).toMatchObject({ state: "delivered", attempts: 2 });
    expect(send).toHaveBeenCalledTimes(2);
    const secondRequest = send.mock.calls[1][0] as Request;
    expect(secondRequest.headers.get("idempotency-key")).toBe(
      firstRequest.headers.get("idempotency-key")
    );
    expect(await secondRequest.clone().text()).toBe(firstBody);
  });
  it("rejects wrong digest/signature and bounds retries to three attempts", async () => {
    await activate(await create());
    send.mockImplementation(async (request: Request) => {
      const response = await acknowledged(request.clone());
      response.headers.set("x-spine-receipt-signature", "0".repeat(64));
      return response;
    });
    await check();
    const row = deliveries()[0];
    await request(`/deliveries/${row.id}/retry`, "POST", {});
    await request(`/deliveries/${row.id}/retry`, "POST", {});
    expect(deliveries()[0]).toMatchObject({ state: "failed", attempts: 3, receipt_json: null });
    expect((await request(`/deliveries/${row.id}/retry`, "POST", {})).status).toBe(409);
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("claims each outbox item once under concurrent drains", async () => {
    await activate(await create());
    deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
    await check();
    await Promise.all([
      drainDeveloperDeliveries(deps, send, scope),
      drainDeveloperDeliveries(deps, send, scope),
    ]);
    expect(send).toHaveBeenCalledOnce();
  });
  it("a changed approved-origin policy blocks queued delivery without an outbound call", async () => {
    await activate(await create());
    deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
    await check();
    deps.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS = "https://different.example.com";
    await drainDeveloperDeliveries(deps, send, scope);
    expect(send).not.toHaveBeenCalled();
    expect(deliveries()[0].state).toBe("retry");
  });
  it("reports unavailable and refuses activation when delivery owner is unbound", async () => {
    const hook = await create();
    deps.delivery = undefined;
    expect((await json(await request())).webhookRuntime).toMatchObject({ available: false });
    expect(
      (await request(`/webhooks/${hook.id}`, "PATCH", { revision: 1, state: "active" })).status
    ).toBe(503);
  });
});

describe("developer evidence and concurrent state boundaries", () => {
  it.each([{ success: false, results: [] }, { success: true }, { results: [] }])(
    "does not translate malformed D1 lists into empty success: %o",
    async (malformed) => {
      const prepare = db.prepare.bind(db);
      vi.spyOn(db, "prepare").mockImplementation((query) => {
        const statement = prepare(query);
        vi.spyOn(statement, "all").mockResolvedValue(malformed as unknown as D1Result);
        return statement;
      });
      expect((await request()).status).toBe(503);
    }
  );
  it("does not translate a missing aggregate row into zero usage", async () => {
    const prepare = db.prepare.bind(db);
    vi.spyOn(db, "prepare").mockImplementation((query) => {
      const statement = prepare(query);
      if (query.includes("COUNT(*)")) vi.spyOn(statement, "first").mockResolvedValue(null);
      return statement;
    });
    expect((await request()).status).toBe(503);
  });
  it("deduplicates simultaneous endpoint registration and rejects changed reuse", async () => {
    const body = {
      name: "Receiver",
      url: origin + "/events",
      signingSecret,
      requestKey: "same-registration",
    };
    const responses = await Promise.all([
      request("/webhooks", "POST", body),
      request("/webhooks", "POST", body),
    ]);
    expect(responses.every((response) => response.ok)).toBe(true);
    const bodies = await Promise.all(responses.map(json));
    expect(bodies.map((body) => (body.webhook as { id: string }).id)[0]).toBe(
      bodies.map((body) => (body.webhook as { id: string }).id)[1]
    );
    expect(sql.prepare("SELECT count(*) AS count FROM developer_webhooks").get()?.count).toBe(1);
    expect((await request("/webhooks", "POST", { ...body, name: "Changed" })).status).toBe(409);
  });
  it("rechecks revocation immediately before sending after asynchronous signing", async () => {
    const active = await activate(await create());
    deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
    await check();
    const sign = crypto.subtle.sign.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "sign").mockImplementation(async (...args) => {
      const signed = await sign(...args);
      sql
        .prepare("UPDATE developer_webhooks SET state='revoked',revision=revision+1 WHERE id=?")
        .run(active.id);
      return signed;
    });
    await drainDeveloperDeliveries(deps, send, scope);
    expect(send).not.toHaveBeenCalled();
    expect(deliveries()[0].state).toBe("cancelled");
  });
  it.each(["paused", "revoked"])(
    "does not schedule another attempt when endpoint becomes %s during an in-flight request",
    async (state) => {
      const active = await activate(await create());
      send.mockImplementation(async () => {
        sql
          .prepare("UPDATE developer_webhooks SET state=?,revision=revision+1 WHERE id=?")
          .run(state, active.id);
        throw new Error("lost acknowledgement");
      });
      await check();
      expect(deliveries()[0].state).toBe(state === "paused" ? "held" : "cancelled");
      await drainDeveloperDeliveries(deps, send, scope);
      expect(send).toHaveBeenCalledOnce();
    }
  );
  it("bounds receiver responses and never follows redirects", async () => {
    await activate(await create());
    send.mockResolvedValueOnce(new Response("x".repeat(2049)));
    await check();
    expect(deliveries()[0]).toMatchObject({ state: "retry", receipt_json: null });
    send.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: "http://127.0.0.1" } })
    );
    await request(`/deliveries/${deliveries()[0].id}/retry`, "POST", {});
    expect(deliveries()[0]).toMatchObject({ state: "retry", receipt_json: null });
    expect((send.mock.calls[1][0] as Request).redirect).toBe("manual");
  });
  it("recovers a crashed claim with the same delivery identity and bounds the final expired lease", async () => {
    await activate(await create());
    deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
    await check();
    const row = deliveries()[0];
    sql
      .prepare(
        "UPDATE developer_delivery_outbox SET state='sending',claim_id='lost',lease_until='2020-01-01',attempts=1 WHERE id=?"
      )
      .run(row.id as string);
    await drainDeveloperDeliveries(deps, send, scope);
    expect(deliveries()[0]).toMatchObject({ id: row.id, state: "delivered", attempts: 2 });
    sql
      .prepare(
        "UPDATE developer_delivery_outbox SET state='sending',claim_id='lost',lease_until='2020-01-01',attempts=3 WHERE id=?"
      )
      .run(row.id as string);
    await drainDeveloperDeliveries(deps, send, scope);
    expect(deliveries()[0]).toMatchObject({
      state: "failed",
      last_error: "acknowledgement_not_confirmed",
    });
    expect(send).toHaveBeenCalledOnce();
  });
  it("bounds the real read response and records an unavailable observation", async () => {
    dispatch.mockResolvedValueOnce(new Response('"' + "x".repeat(128_001) + '"'));
    const response = await json(await check());
    expect(response.check).toMatchObject({ state: "unavailable" });
    expect(response.result).toEqual({ error: "read_unavailable" });
  });
  it("keeps the outbound runtime private and explicitly public-network-only", () => {
    const config = readFileSync(
      new NodeURL("../wrangler.developer-delivery.toml", import.meta.url),
      "utf8"
    );
    expect(config).toContain('"global_fetch_strictly_public"');
    expect(config).toContain("workers_dev = false");
    expect(config).toContain("preview_urls = false");
    expect(config).toContain('crons = ["* * * * *"]');
    expect(config).not.toMatch(/^routes\s*=/m);
  });
});
it("scheduled delivery progresses a retained retry without another UI action", async () => {
  const { default: worker } = await import("./developer-delivery-worker");
  await activate(await create());
  deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
  await check();
  vi.stubGlobal("fetch", send);
  try {
    await worker.scheduled({} as ScheduledEvent, deps);
    expect(deliveries()[0]).toMatchObject({ state: "delivered", attempts: 1 });
    expect(send).toHaveBeenCalledOnce();
    expect(worker.fetch().status).toBe(404);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("pausing while a claim is being signed holds it before sending", async () => {
  const active = await activate(await create());
  deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
  await check();
  const sign = crypto.subtle.sign.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, "sign").mockImplementation(async (...args) => {
    const signed = await sign(...args);
    sql
      .prepare("UPDATE developer_webhooks SET state='paused',revision=revision+1 WHERE id=?")
      .run(active.id);
    return signed;
  });
  await drainDeveloperDeliveries(deps, send, scope);
  expect(send).not.toHaveBeenCalled();
  expect(deliveries()[0].state).toBe("held");
  expect(sql.prepare("SELECT outcome FROM developer_delivery_attempts").get()?.outcome).toBe(
    "held"
  );
});
it.each(["paused", "revoked"])(
  "scheduler resolves an expired claim after %s without sending",
  async (state) => {
    const { default: worker } = await import("./developer-delivery-worker");
    const active = await activate(await create());
    deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
    await check();
    const row = deliveries()[0];
    sql
      .prepare(
        "UPDATE developer_delivery_outbox SET state='sending',claim_id='lost',lease_until='2020-01-01',attempts=1 WHERE id=?"
      )
      .run(row.id as string);
    sql
      .prepare(
        "INSERT INTO developer_delivery_attempts(id,delivery_id,attempt,started_at,outcome) VALUES('dat_lost',?,1,'2020-01-01','sending')"
      )
      .run(row.id as string);
    sql
      .prepare("UPDATE developer_webhooks SET state=?,revision=revision+1 WHERE id=?")
      .run(state, active.id);
    vi.stubGlobal("fetch", send);
    try {
      await worker.scheduled({} as ScheduledEvent, deps);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(send).not.toHaveBeenCalled();
    expect(deliveries()[0].state).toBe(state === "paused" ? "held" : "cancelled");
    expect(
      sql.prepare("SELECT outcome FROM developer_delivery_attempts WHERE id='dat_lost'").get()
        ?.outcome
    ).toBe("unverified");
  }
);
it("a pause/resume revision race defers a delivery instead of losing it", async () => {
  const active = await activate(await create());
  deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
  await check();
  const sign = crypto.subtle.sign.bind(crypto.subtle);
  const mocked = vi.spyOn(crypto.subtle, "sign").mockImplementation(async (...args) => {
    const signed = await sign(...args);
    sql.prepare("UPDATE developer_webhooks SET revision=revision+2 WHERE id=?").run(active.id);
    return signed;
  });
  await drainDeveloperDeliveries(deps, send, scope);
  expect(send).not.toHaveBeenCalled();
  expect(deliveries()[0].state).toBe("retry");
  mocked.mockRestore();
  sql.prepare("UPDATE developer_delivery_outbox SET next_attempt_at='2020-01-01'").run();
  await drainDeveloperDeliveries(deps, send, scope);
  expect(deliveries()[0].state).toBe("delivered");
});
it("will not send when the durable attempt write reports failure", async () => {
  await activate(await create());
  deps.delivery = { dispatch: async () => ({ available: true, attempted: 0, acknowledged: 0 }) };
  await check();
  const prepare = db.prepare.bind(db);
  vi.spyOn(db, "prepare").mockImplementation((query) => {
    const statement = prepare(query);
    if (query.startsWith("INSERT INTO developer_delivery_attempts"))
      vi.spyOn(statement, "run").mockResolvedValue({ success: false } as unknown as D1Result);
    return statement;
  });
  await expect(drainDeveloperDeliveries(deps, send, scope)).rejects.toThrow(
    "delivery_persistence_unavailable"
  );
  expect(send).not.toHaveBeenCalled();
  expect(deliveries()[0].state).toBe("sending");
});
