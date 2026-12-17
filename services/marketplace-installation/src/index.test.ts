import { describe, expect, it, vi } from "vitest";

import worker from "./index";

function installationRow(status = "binding") {
  return {
    installation_id: "installation-a",
    installation_attempt_id: "attempt-a",
    channel: "chatgpt",
    status: status as string,
    external_installation_id: "host-installation-a",
    external_account_id: "account-a",
    external_team_id: null,
    tenant_id: "tenant-a",
    workspace_id: "workspace-a",
    spine_network_id: "spine-network-a",
    connector_binding_id: null as string | null,
    spine_connection_id: null as string | null,
    credential_ref: null as string | null,
    hydration_ref: null as string | null,
    granted_scopes: "[]",
    requested_scopes: "[]",
    consent_payload: "{}",
    return_url: null,
    continue_url: null,
    redirect_url: null,
    error_code: null,
    error_message: null,
    created_at: "2026-08-06T00:00:00.000Z",
    updated_at: "2026-08-06T00:00:00.000Z",
    activated_at: null as string | null,
    expires_at: null,
  };
}

function createDb(status = "binding") {
  const row = installationRow(status);
  return {
    row,
    exec: vi.fn(async () => undefined),
    // Schema bootstrap sends DDL as a batch of single statements.
    batch: vi.fn(async (statements: Array<{ run: () => Promise<unknown> }>) =>
      Promise.all(statements.map((s) => s.run()))
    ),
    prepare: vi.fn((sql: string) => ({
      run: vi.fn(async () => ({ success: true })),
      bind: (...binds: Array<string | null>) => ({
        first: vi.fn(async () => ({ ...row })),
        run: vi.fn(async () => {
          if (sql.includes("SET status = ?, updated_at = ?")) {
            row.status = String(binds[0]);
            if (sql.includes("connector_binding_id = ?")) {
              row.connector_binding_id = binds[2];
              row.spine_connection_id = binds[3];
              row.credential_ref = binds[4];
            }
          }
          if (sql.includes("SET status = 'active'")) {
            row.status = "active";
            row.activated_at = binds[0];
            if (sql.includes("hydration_ref = ?")) {
              row.hydration_ref = binds[2];
            }
          }
          return { success: true };
        }),
      }),
    })),
  };
}

function activate(
  body: Record<string, unknown>,
  db: ReturnType<typeof createDb>,
  loader?: Fetcher
) {
  return worker.fetch!(
    new Request(
      "https://marketplace.internal/api/v1/marketplace/installations/installation-a/activate",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant-id": "tenant-a" },
        body: JSON.stringify(body),
      }
    ),
    { DB: db as unknown as D1Database, LOADER: loader },
    { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext
  );
}

function hydrationComplete(body: Record<string, unknown>, db: ReturnType<typeof createDb>) {
  return worker.fetch!(
    new Request(
      "https://marketplace.internal/api/v1/marketplace/installations/installation-a/hydration-complete",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant-id": "tenant-a" },
        body: JSON.stringify(body),
      }
    ),
    { DB: db as unknown as D1Database },
    { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext
  );
}

describe("Marketplace activation evidence", () => {
  it("does not activate without connector and Spine lineage references", async () => {
    const db = createDb();
    const response = await activate({}, db);

    expect(response.status).toBe(400);
    expect(db.row.status).toBe("binding");
  });

  it("requires both evidence identifiers", async () => {
    const db = createDb();
    const response = await activate({ connectorBindingId: "binding-a" }, db);

    expect(response.status).toBe(400);
    expect(db.row.status).toBe("binding");
  });

  it("lands in hydrating — activation is not a status flip", async () => {
    const db = createDb();
    const response = await activate(
      { connectorBindingId: "binding-a", spineConnectionId: "spine-connection-a" },
      db
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(db.row.status).toBe("hydrating");
    expect(body.data).toMatchObject({
      status: "hydrating",
      connectorBindingId: "binding-a",
      spineConnectionId: "spine-connection-a",
    });
    expect(body.hydrationDispatch).toBe("not_requested");
  });

  it("dispatches initial hydration to the Loader when a descriptor is supplied", async () => {
    const db = createDb();
    const loaderFetch = vi.fn(async (_input: Request) => new Response("{}", { status: 200 }));
    const response = await activate(
      {
        connectorBindingId: "binding-a",
        spineConnectionId: "spine-connection-a",
        hydration: { connector: "salesforce", entityTypes: ["account", "contact"] },
      },
      db,
      { fetch: loaderFetch } as unknown as Fetcher
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.hydrationDispatch).toBe("dispatched");
    expect(loaderFetch).toHaveBeenCalledOnce();
    const dispatched = loaderFetch.mock.calls[0]?.[0] as Request;
    expect(new URL(dispatched.url).pathname).toBe("/internal/creamy");
    const dispatchedBody = (await dispatched.json()) as any;
    expect(dispatchedBody).toMatchObject({
      connector: "salesforce",
      entityTypes: ["account", "contact"],
    });
  });

  it("reports hydration as unavailable when LOADER is not bound", async () => {
    const db = createDb();
    const response = await activate(
      {
        connectorBindingId: "binding-a",
        spineConnectionId: "spine-connection-a",
        hydration: { connector: "salesforce", entityTypes: ["account"] },
      },
      db
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.hydrationDispatch).toBe("unavailable");
    expect(db.row.status).toBe("hydrating");
  });

  it("hydration-complete flips hydrating → active with an evidence reference", async () => {
    const db = createDb("hydrating");
    const response = await hydrationComplete({ hydrationRef: "creamy-job-123" }, db);
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(db.row.status).toBe("active");
    expect(body.data).toMatchObject({
      status: "active",
      hydrationRef: "creamy-job-123",
    });
  });

  it("hydration-complete requires the evidence reference", async () => {
    const db = createDb("hydrating");
    const response = await hydrationComplete({}, db);

    expect(response.status).toBe(400);
    expect(db.row.status).toBe("hydrating");
  });

  it("hydration-complete rejects a non-hydrating install", async () => {
    const db = createDb("binding");
    const response = await hydrationComplete({ hydrationRef: "creamy-job-123" }, db);

    expect(response.status).toBe(409);
    expect(db.row.status).toBe("binding");
  });
});
