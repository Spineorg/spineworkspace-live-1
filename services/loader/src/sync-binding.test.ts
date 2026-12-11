import { beforeEach, describe, expect, it, vi } from "vitest";

const nango = vi.hoisted(() => vi.fn());
const nativeToken = vi.hoisted(() => vi.fn());
vi.mock("./bound-sync", async (original) => ({
  ...(await original<typeof import("./bound-sync")>()),
  resolveBoundSync: nango,
}));
vi.mock("./lib/token-refresh", () => ({ getValidAccessToken: nativeToken }));

import { resolveSyncBinding, SyncBindingDenied } from "./sync-binding";

const base = { tenantId: "tenant-a", workspaceId: "workspace-a", provider: "hubspot" };

function connector(answers: Record<string, () => Response>) {
  const calls: { path: string; body: any; secret: string | null }[] = [];
  const fetcher = {
    fetch: vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      calls.push({
        path,
        body: await request.json(),
        secret: request.headers.get("x-service-secret"),
      });
      return answers[path]();
    }),
  } as unknown as Fetcher;
  return { fetcher, calls };
}

function nativeDb(row: unknown) {
  const bind = vi.fn(() => ({ first: async () => row }));
  return { db: { prepare: () => ({ bind }) } as unknown as D1Database, bind };
}

beforeEach(() => vi.clearAllMocks());

describe("resolveSyncBinding", () => {
  it("keeps Nango connections on their existing check", async () => {
    nango.mockResolvedValue({ accessToken: "nango-token", metadata: { a: 1 } });
    const scope = { ...base, connectionId: "nango:hubspot:tenant-a" };
    expect(await resolveSyncBinding({}, scope)).toEqual({
      mode: "nango",
      accessToken: "nango-token",
      metadata: { a: 1 },
    });
    expect(nango).toHaveBeenCalledWith({}, scope);
  });

  it("gives a Composio proxy-mode connection a transport and no token", async () => {
    const { fetcher, calls } = connector({
      "/internal/composio/sync/binding": () =>
        Response.json({ mode: "proxy", metadata: { subdomain: "acme" } }),
      "/internal/composio/sync/proxy": () =>
        Response.json({ status: 200, data: { results: [] }, headers: { "x-a": "1" } }),
    });
    const scope = { ...base, connectionId: "composio:intent-1" };
    const binding = await resolveSyncBinding({ CONNECTOR: fetcher, SERVICE_SECRET: "s" }, scope);
    expect(binding).toMatchObject({
      mode: "composio-proxy",
      accessToken: null,
      metadata: { subdomain: "acme" },
    });
    expect(binding.transport).toBeTypeOf("function");

    const request = { method: "GET", url: "https://api.hubapi.com/x", headers: {}, body: null };
    expect(await binding.transport!(request)).toEqual({
      status: 200,
      data: { results: [] },
      headers: { "x-a": "1" },
    });
    expect(calls[1]).toEqual({
      path: "/internal/composio/sync/proxy",
      body: { ...scope, request },
      secret: "s",
    });
  });

  it("uses a Composio token-mode token for this page only", async () => {
    const { fetcher } = connector({
      "/internal/composio/sync/binding": () =>
        Response.json({ mode: "token", metadata: {}, accessToken: "short-lived" }),
    });
    const binding = await resolveSyncBinding(
      { CONNECTOR: fetcher, SERVICE_SECRET: "s" },
      { ...base, provider: "github", connectionId: "composio:intent-1" }
    );
    expect(binding).toEqual({ mode: "composio-token", accessToken: "short-lived", metadata: {} });
  });

  it.each([
    [403, "sync_binding_denied"],
    [409, "reauthorization_required"],
  ])(
    "turns a Connector %i into a refusal the sync marks for reauthorization",
    async (status, error) => {
      const { fetcher } = connector({
        "/internal/composio/sync/binding": () => Response.json({ error }, { status }),
      });
      const attempt = resolveSyncBinding(
        { CONNECTOR: fetcher, SERVICE_SECRET: "s" },
        { ...base, connectionId: "composio:intent-1" }
      );
      await expect(attempt).rejects.toBeInstanceOf(SyncBindingDenied);
      await expect(attempt).rejects.toThrow(error);
    }
  );

  it("reports Composio as unavailable without the Connector or the service secret", async () => {
    const scope = { ...base, connectionId: "composio:intent-1" };
    const { fetcher } = connector({
      "/internal/composio/sync/binding": () => Response.json({ error: "x" }, { status: 503 }),
    });
    for (const env of [{}, { CONNECTOR: fetcher }, { CONNECTOR: fetcher, SERVICE_SECRET: "s" }]) {
      const attempt = resolveSyncBinding(env, scope);
      await expect(attempt).rejects.toThrow("sync_binding_unavailable");
      await expect(attempt).rejects.not.toBeInstanceOf(SyncBindingDenied);
    }
  });

  it("reads Spine-owned OAuth connections from the encrypted token store", async () => {
    nativeToken.mockResolvedValue("native-token");
    const { db, bind } = nativeDb({ metadata: JSON.stringify({ instance_url: "https://x" }) });
    const binding = await resolveSyncBinding(
      { EDGE_DB: db, TOKEN_ENCRYPTION_KEY: "k" },
      { ...base, connectionId: "native:hubspot:tenant-a" }
    );
    expect(binding).toEqual({
      mode: "native",
      accessToken: "native-token",
      metadata: { instance_url: "https://x" },
    });
    expect(bind).toHaveBeenCalledWith("tenant-a", "hubspot");
  });

  it("refuses Spine-owned connections that are missing or belong to another tenant", async () => {
    const { db } = nativeDb(null);
    for (const connectionId of [
      "native:hubspot:tenant-a",
      "native:hubspot:tenant-b",
      "native:salesforce:tenant-a",
    ]) {
      await expect(
        resolveSyncBinding({ EDGE_DB: db, TOKEN_ENCRYPTION_KEY: "k" }, { ...base, connectionId })
      ).rejects.toBeInstanceOf(SyncBindingDenied);
    }
    expect(nativeToken).not.toHaveBeenCalled();
  });

  it("refuses unknown brokers and a missing workspace", async () => {
    for (const scope of [
      { ...base, connectionId: "managed:host:hubspot" },
      { ...base, workspaceId: "", connectionId: "composio:intent-1" },
    ]) {
      await expect(resolveSyncBinding({}, scope)).rejects.toBeInstanceOf(SyncBindingDenied);
    }
  });
});
