import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import connector from "../src/routes/capability";
import loader from "../../loader/src/index";

const tenant = "tenant-a";
const workspace = "workspace-a";
const connection = "connection-a";
const headers = {
  "content-type": "application/json",
  "x-service-secret": "test-secret",
  "x-tenant-id": tenant,
  "x-workspace-id": workspace,
};
let sqlite: DatabaseSync;
let db: D1Database;
let loaderFetch: ReturnType<typeof vi.fn>;
let env: Record<string, unknown>;

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`CREATE TABLE tenant_connections (
    id TEXT PRIMARY KEY, tenant_id TEXT, workspace_id TEXT, provider TEXT,
    connection_type TEXT, status TEXT, authorization_status TEXT, granted_scopes TEXT
  );
  INSERT INTO tenant_connections VALUES ('connection-a','tenant-a','workspace-a','spine',
    'spine_proof','healthy','active','[]');`);
  db = {
    prepare(sql: string) {
      const query = sqlite.prepare(sql);
      let values: any[] = [];
      const statement = {
        bind(...args: any[]) {
          values = args;
          return statement;
        },
        async first() {
          return query.get(...values) ?? null;
        },
        async all() {
          return { results: query.all(...values) };
        },
        async run() {
          const result = query.run(...values);
          return { success: true, meta: { changes: result.changes } };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  loaderFetch = vi.fn((req: Request) =>
    loader.fetch(req, { EDGE_DB: db, SERVICE_SECRET: "test-secret" } as never)
  );
  env = { EDGE_DB: db, SERVICE_SECRET: "test-secret", LOADER: { fetch: loaderFetch } };
});
afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

const dispatchBody = () => ({
  tool_capability_id: "spine.proof.echo@1",
  connection_id: connection,
  idempotency_key: "test-idempotency",
  execution_plan_id: "test-plan",
  input: { proofAnchor: "proof-one", message: "local transport proof" },
});
async function post(path: "dispatch" | "observe", body: unknown, override = headers) {
  const response = await connector.request(
    `/internal/capability/${path}`,
    {
      method: "POST",
      headers: override,
      body: JSON.stringify(body),
    },
    env as never
  );
  return { response, body: (await response.json()) as any };
}
function observationBody() {
  return {
    tool_capability_id: "spine.proof.echo@1",
    connection_id: connection,
    provider_reference: "proof-one",
    idempotency_key: "test-idempotency",
    expected_effects: [],
  };
}

describe("real Connector to Loader boundary (local diagnostic records only)", () => {
  it("authenticates the transport and reads the diagnostic record independently", async () => {
    const sent = await post("dispatch", dispatchBody());
    expect(sent.response.status).toBe(200);
    expect(sent.body).toMatchObject({ acknowledged: true, provider_reference: "proof-one" });
    const request = loaderFetch.mock.calls[0][0];
    expect(request.headers.get("x-service-secret")).toBe("test-secret");
    expect(request.headers.get("x-tool-capability-id")).toBe("spine.proof.echo@1");
    const observed = await post("observe", observationBody());
    expect(observed.body.observed_effects).toHaveLength(1);
    expect(observed.body.observed_effects[0]).toMatchObject({
      targetId: "proof-one",
      source: "provider_read_back",
      attributes: {
        message: "local transport proof",
        connection_id: connection,
        tenant_id: tenant,
      },
    });
    expect(loaderFetch).toHaveBeenCalledTimes(2);
  });

  it.each(["authorization_status = 'revoked'", "status = 'revoked'"])(
    "refuses dispatch and readback after %s",
    async (change) => {
      await post("dispatch", dispatchBody());
      sqlite.exec(`UPDATE tenant_connections SET ${change}`);
      loaderFetch.mockClear();
      expect((await post("dispatch", dispatchBody())).response.status).toBe(409);
      expect((await post("observe", observationBody())).body.observed_effects).toEqual([]);
      expect(loaderFetch).not.toHaveBeenCalled();
    }
  );

  it.each([{ "x-tenant-id": "tenant-b" }, { "x-workspace-id": "workspace-b" }])(
    "rejects a foreign scope %j before transport",
    async (change) => {
      expect(
        (await post("dispatch", dispatchBody(), { ...headers, ...change })).response.status
      ).toBe(409);
      expect(loaderFetch).not.toHaveBeenCalled();
    }
  );

  it("does not recurse to Connector or invent native credentials for an unbound provider", async () => {
    sqlite.exec(
      `UPDATE tenant_connections SET provider='salesforce', connection_type='salesforce', granted_scopes='["api","refresh_token"]'`
    );
    const result = await post("dispatch", {
      ...dispatchBody(),
      tool_capability_id: "salesforce.account.update@3",
      input: { accountId: "001abc", fields: { Name: "Approved name" } },
    });
    expect(result.response.status).toBe(409);
    expect(result.body.error.code).toBe("provider_operation_not_bound");
    expect(loaderFetch).toHaveBeenCalledTimes(1);
    expect(
      (
        await post("observe", {
          ...observationBody(),
          tool_capability_id: "salesforce.account.update@3",
        })
      ).body.observed_effects
    ).toEqual([]);
  });

  it("does not manufacture a Gmail record when a transport acknowledges without a provider id", async () => {
    sqlite.exec(
      `UPDATE tenant_connections SET provider='gmail', connection_type='google_workspace', granted_scopes='["https://www.googleapis.com/auth/gmail.send"]'`
    );
    loaderFetch.mockResolvedValue(Response.json({ acknowledged: true }));
    const result = await post("dispatch", {
      ...dispatchBody(),
      tool_capability_id: "gmail.email.send@2",
    });
    expect(result.response.status).toBe(200);
    expect(result.body.acknowledged).toBe(true);
    expect(result.body.provider_reference).toBeUndefined();
    // SQLite has no spine_entities table: the old synthetic write would fail.
  });

  it.each([
    { observation: undefined },
    { observation: { source: "provider_read_back", tenant_id: "tenant-b" } },
    { observation: { source: "provider_response" } },
    { observation: { observed_at: "2020-01-01T00:00:00.000Z" } },
  ])("does not upgrade cached, foreign or stale records into readback %j", async (override) => {
    loaderFetch.mockResolvedValue(Response.json({ record: { id: "proof-one" }, ...override }));
    expect((await post("observe", observationBody())).body.observed_effects).toEqual([]);
  });

  it("does not fall back to local projections when the provider read fails", async () => {
    sqlite.exec(`CREATE TABLE spine_entities (id TEXT, tenant_id TEXT, data TEXT);
      INSERT INTO spine_entities VALUES ('proof-one','tenant-a','{"message":"fake cached success"}');`);
    loaderFetch.mockResolvedValue(new Response("unavailable", { status: 503 }));
    expect((await post("observe", observationBody())).body.observed_effects).toEqual([]);
  });

  it.each([
    {},
    { "x-service-secret": "wrong" },
    { "x-service-secret": "test-secret", "x-tenant-id": tenant },
  ])("guards direct Loader capability calls %j", async (requestHeaders) => {
    const response = await loader.fetch(
      new Request(`https://loader/internal/connections/${connection}/operations/proof.echo`, {
        method: "POST",
        headers: { "content-type": "application/json", ...requestHeaders },
        body: JSON.stringify({ input: {} }),
      }),
      { EDGE_DB: db, SERVICE_SECRET: "test-secret" } as never
    );
    expect([400, 403]).toContain(response.status);
  });
});
