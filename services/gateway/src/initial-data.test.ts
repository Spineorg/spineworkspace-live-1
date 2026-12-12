import { describe, expect, it, vi } from "vitest";
import { routeInitialData } from "./initial-data";

const actor = { tenantId: "tenant-a", workspaceId: "workspace-a", userId: "person-a" };
function connection(provider: string, fields: Record<string, unknown> = {}) {
  return {
    id: `nango:${provider}:tenant-a`,
    provider,
    connector_id: provider,
    connection_type: "oauth2",
    status: "healthy",
    authorization_status: "active",
    granted_scopes: "read",
    created_at: "2026-10-01",
    updated_at: "2026-10-27",
    workspace_id: "workspace-a",
    ...fields,
  };
}
function fixture(rows: ReturnType<typeof connection>[]) {
  const bind = vi.fn(() => ({ all: async () => ({ results: rows }) }));
  const fetch = vi.fn();
  const env = {
    DB: { prepare: vi.fn(() => ({ bind })) },
    CONNECTOR_SYNC: { fetch },
  } as unknown as Parameters<typeof routeInitialData>[1];
  const run = (method = "GET", body?: string, view?: "inspect") =>
    routeInitialData(
      new Request("https://gateway.test/api/v1/workspace/initial-data", {
        method,
        ...(body ? { body } : {}),
      }),
      env,
      actor,
      view
    );
  return { run, fetch, bind };
}

async function payload(response: Response) {
  return (await response.json()) as { providers: Array<Record<string, unknown>> };
}

describe("independent authorized initial data", () => {
  it.each(["GET", "POST"])(
    "retains the second provider when the first %s fails",
    async (method) => {
      const f = fixture([connection("salesforce"), connection("hubspot")]);
      f.fetch.mockImplementation(async (request: Request) => {
        const provider =
          request.method === "POST"
            ? ((await request.json()) as { provider: string }).provider
            : new URL(request.url).pathname.split("/").at(-1);
        if (provider === "salesforce") throw new Error("provider unavailable");
        return Response.json({ status: "healthy", last_full_sync_at: "2026-10-27T00:00:00Z" });
      });
      const response = await f.run(method);
      expect(response.status).toBe(200);
      expect((await payload(response)).providers).toEqual([
        {
          provider: "salesforce",
          connectionId: "nango:salesforce:tenant-a",
          state: "unavailable",
          error: "sync_unavailable",
        },
        expect.objectContaining({
          provider: "hubspot",
          state: method === "POST" ? "started" : "healthy",
        }),
      ]);
      expect(f.bind).toHaveBeenCalledWith("tenant-a");
      expect(f.fetch).toHaveBeenCalledTimes(2);
    }
  );
  it("reads independent providers concurrently so a slow source does not delay admission of another", async () => {
    const f = fixture([connection("salesforce"), connection("hubspot")]);
    let rejectFirst!: (error: Error) => void;
    f.fetch.mockImplementation((request: Request) =>
      request.url.endsWith("/salesforce")
        ? new Promise((_resolve, reject) => {
            rejectFirst = reject;
          })
        : Promise.resolve(Response.json({ status: "healthy" }))
    );
    const result = f.run();
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(2));
    rejectFirst(new Error("timeout"));
    expect((await payload(await result)).providers.map((provider) => provider.state)).toEqual([
      "unavailable",
      "healthy",
    ]);
  });
  it.each([null, [], {}, { status: "invented_success" }])(
    "does not certify malformed status %j",
    async (invalidPayload) => {
      const f = fixture([connection("hubspot")]);
      f.fetch.mockResolvedValue(Response.json(invalidPayload));
      expect((await payload(await f.run())).providers[0]).toMatchObject({ state: "unavailable" });
    }
  );
  it("keeps existing host-owned connections without trying to reconnect or run a managed adapter", async () => {
    const f = fixture([
      connection("salesforce", {
        id: "host:chatgpt:salesforce",
        connector_id: "host:chatgpt",
        connection_type: "host",
      }),
    ]);
    expect((await payload(await f.run("POST"))).providers).toEqual([
      {
        provider: "salesforce",
        connectionId: "host:chatgpt:salesforce",
        state: "awaiting_host_data",
      },
    ]);
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it("does not read sync status for revoked or foreign-workspace connections", async () => {
    const f = fixture([
      connection("salesforce", { authorization_status: "revoked" }),
      connection("hubspot", { workspace_id: "workspace-b" }),
    ]);
    expect((await payload(await f.run())).providers).toEqual([
      {
        provider: "salesforce",
        connectionId: "nango:salesforce:tenant-a",
        state: "authorization_required",
      },
    ]);
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it.each([
    { workspaceId: "workspace-b", connectionId: "nango:hubspot:tenant-a" },
    { workspaceId: "workspace-a", connectionId: "a-different-account" },
    { workspaceId: "workspace-a", connectionId: "nango:hubspot:tenant-a", lastSyncStarted: "2026-10-01T00:00:00Z" },
    {},
  ])("withholds inspection evidence for a mismatched or unscoped sync record %j", async (scope) => {
    const f = fixture([connection("hubspot")]);
    f.fetch.mockResolvedValue(Response.json({
      ...scope,
      provider: "hubspot",
      status: "healthy",
      last_creamy_at: "2026-11-09T01:00:00Z",
      error: "provider payload",
    }));
    expect((await payload(await f.run("GET", undefined, "inspect"))).providers).toEqual([
      { provider: "hubspot", connectionId: "nango:hubspot:tenant-a", state: "status_unverified" },
    ]);
  });

  it("reports scoped sync status without forwarding payloads or cursors", async () => {
    const f = fixture([connection("hubspot")]);
    f.fetch.mockResolvedValue(Response.json({
      workspaceId: actor.workspaceId,
      connectionId: "nango:hubspot:tenant-a",
      provider: "hubspot",
      status: "error",
      phase: "creamy",
      last_creamy_at: "2026-11-09T01:00:00Z",
      syncCoverage: "bounded",
      lastSyncStarted: "2026-11-09T00:00:00Z",
      last_full_sync_at: "2026-10-01T00:00:00Z",
      error: "provider payload",
      entity_cursors: { account: "opaque cursor" },
    }));
    expect((await payload(await f.run("GET", undefined, "inspect"))).providers).toEqual([
      {
        provider: "hubspot", connectionId: "nango:hubspot:tenant-a", state: "error",
        phase: "creamy", lastCreamyAt: "2026-11-09T01:00:00Z", coverage: "bounded",
      },
    ]);
    expect(f.fetch.mock.calls[0][0].method).toBe("GET");
  });

  it("does not inspect either of two active bindings for a tenant-provider", async () => {
    const f = fixture([
      connection("hubspot"),
      connection("hubspot", { id: "a-second-account", workspace_id: "workspace-b" }),
    ]);
    expect((await payload(await f.run("GET", undefined, "inspect"))).providers).toEqual([
      { provider: "hubspot", connectionId: "nango:hubspot:tenant-a", state: "adapter_required" },
    ]);
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("keeps a true absence of sync history distinct from an unverified scope", async () => {
    const f = fixture([connection("hubspot")]);
    f.fetch.mockResolvedValue(Response.json({ provider: "hubspot", status: "not_configured" }));
    expect((await payload(await f.run("GET", undefined, "inspect"))).providers[0]).toMatchObject({
      state: "not_configured",
    });
  });

  it("rejects sync commands through the inspection contract", async () => {
    const f = fixture([connection("hubspot")]);
    expect((await f.run("POST", "{}", "inspect")).status).toBe(405);
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("does not accept caller-supplied provider or identity choices", async () => {
    const f = fixture([]);
    expect(
      (await f.run("POST", JSON.stringify({ tenantId: "other", provider: "salesforce" }))).status
    ).toBe(400);
    expect(f.bind).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });
});
