import { describe, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";
import { createPlatformClient, type ContextFetchInput, type RequestContext } from "./index.js";

const baseUrl = "https://gateway-test.example.com";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("portable workspace contracts", () => {
  it("preserves entry/discovery/profile/compose/entity360 responses and uses serving routes", async () => {
    const responses = [
      { decision: "onboard", active_tenant: null, memberships: [], workbench_state: null },
      { state: "partial", data: { navigation: [], approvals: { pending: 0, urgent: 0 } } },
      { profile: { status: "configured", projectionId: "cs" }, workbench_state: "unpopulated" },
      { workbench: { entities: {} }, workbench_state: "new_workspace", next_actions: ["create_work"] },
      { spine: { id: "company/7", status: "not_found" }, memory: [], signals: [], twinInsight: null },
      { legacy: true },
    ];
    const fetch = vi.fn<typeof globalThis.fetch>();
    for (const response of responses) fetch.mockResolvedValueOnce(json(response));
    const client = createPlatformClient({ baseUrl, fetch, getAccessToken: () => "token" });

    expect(await client.session.entry()).toEqual(responses[0]);
    expect(await client.workspace.discovery()).toEqual(responses[1]);
    expect(await client.workspace.profile({ projection: "cs", view: "account list" })).toEqual(responses[2]);
    expect(await client.workspace.compose("cs", { projection: "cs", view: "accounts" })).toEqual(responses[3]);
    expect(await client.workspace.entity360("company/7")).toEqual(responses[4]);
    expect(await client.workspace.projection("cs")).toEqual(responses[5]);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/api/v1/entry`, `${baseUrl}/api/v1/workspace/discovery`,
      `${baseUrl}/api/v1/projections/profile?projection=cs&view=account+list`,
      `${baseUrl}/api/v1/projections/compose/cs?projection=cs&view=accounts`,
      `${baseUrl}/api/v1/projections/entity360/company%2F7`,
      `${baseUrl}/api/v1/workspace/projection/cs`,
    ]);
  });

  it("keeps the canvas envelope and sends only supported canvas selection fields", async () => {
    const response = { status: 200, body: { profile: { profile: { status: "shared_surface" } }, payload: null, activeContext: null, activeContextState: "not_requested" } };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(response));
    const client = createPlatformClient({ baseUrl, fetch, getAccessToken: () => "token" });
    const input = { projectionId: "cs", viewPath: "accounts", scope: { scope: "team" as const, teamId: "team-1", role: "owner" }, tenantId: "forged", principalId: "forged" };
    expect(await client.workspace.canvas(input)).toEqual(response);
    expect(fetch.mock.calls[0]?.[0]).toBe(`${baseUrl}/api/v1/workspace/canvas`);
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      op: "canvas", canvas: { projectionId: "cs", viewPath: "accounts", scope: { scope: "team", teamId: "team-1" } },
    });
  });

  it("maps bounded context input without forwarding asserted identity and preserves empty responses", async () => {
    const response = { state: "unpopulated", workbench_state: "unpopulated", empty: true, contextId: null, entity: null, reason: "no_context_for_selection", relatedEntities: [], evidence: [], next_actions: ["create_work"] };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(response));
    const client = createPlatformClient({ baseUrl, fetch, getAccessToken: () => "token" });
    const input: ContextFetchInput & { tenantId: string; roles: string[] } = {
      projection: { projectionId: "cs", viewId: "accounts" },
      selection: { entityId: "account-1", entityType: "account" },
      requestedScopes: ["entity", "evidence"], relationshipDepth: 1,
      returnState: { route: "/accounts/account-1", selectionId: "account-1", scrollOffset: 42 },
      purpose: "renewal_review", workId: "work-1", intendedCapability: "company.read",
      temporalScope: { lookbackDays: 7 }, tenantId: "forged", roles: ["owner"],
    };
    expect(await client.context.fetch(input)).toEqual(response);
    expect(fetch.mock.calls[0]?.[0]).toBe(`${baseUrl}/api/v1/context:fetch`);
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    const { tenantId: _tenant, roles: _roles, ...expected } = input;
    expect(body).toEqual(expected);
  });

  it("corrects the legacy connector field while leaving entity selection to the handler", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({ success: true, provider: "hubspot" }));
    const client = createPlatformClient({ baseUrl, fetch, getAccessToken: () => "token" });
    await client.workspace.registerConnector({ connector: "hubspot", entityTypes: ["company"], flowType: "B" });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ provider: "hubspot", flowType: "B" });
  });

  it("preserves nested canvas denial code/details without retrying or changing tenant", async () => {
    const denial = { status: 403, body: { error: "WORK_SCOPE_DENIED", scopeAccess: { personal: true, organization: false, teamIds: [] } } };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json(denial, 403));
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => ({ accessToken: "token", requestedTenantId: "tenant-2" }) });
    await expect(client.workspace.canvas({ scope: { scope: "organization" } })).rejects.toMatchObject({ status: 403, code: "WORK_SCOPE_DENIED", details: denial });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("request identity and cancellation", () => {
  it("uses a fresh atomic context per request, never a mutable old-token/new-tenant pair", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => json({}));
    const token = deferred<string>();
    let selectedTenant = "tenant-a";
    let selectedToken: string | Promise<string> = token.promise;
    const getRequestContext = vi.fn(async () => {
      const requestedTenantId = selectedTenant;
      const accessToken = await selectedToken;
      return { accessToken, requestedTenantId };
    });
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext });
    const oldRead = client.session.me();
    selectedTenant = "tenant-b";
    selectedToken = "token-b";
    await client.session.me();
    token.resolve("token-a");
    await oldRead;
    const pairs = fetch.mock.calls.map(([, init]) => {
      const h = new Headers(init?.headers);
      expect(h.has("x-workspace-id")).toBe(false);
      expect(h.has("x-user-id")).toBe(false);
      expect(h.has("x-role")).toBe(false);
      return [h.get("authorization"), h.get("x-tenant-id")];
    });
    expect(pairs).toEqual([["Bearer token-b", "tenant-b"], ["Bearer token-a", "tenant-a"]]);
    expect(getRequestContext).toHaveBeenCalledTimes(2);
  });

  it("copies a synchronous provider result before yielding", async () => {
    const context = { accessToken: "token-a", requestedTenantId: "tenant-a" };
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({}));
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => context });
    const request = client.session.actor();
    context.accessToken = "token-b";
    context.requestedTenantId = "tenant-b";
    await request;
    const h = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect([h.get("authorization"), h.get("x-tenant-id")]).toEqual(["Bearer token-a", "tenant-a"]);
  });

  it("accepts an auth context Promise from another browser realm", async () => {
    const context = runInNewContext("Promise.resolve({accessToken: 'iframe-token', requestedTenantId: 'tenant-a'})") as Promise<RequestContext>;
    expect(context instanceof Promise).toBe(false);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({}));
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => context });
    await client.session.me();
    const h = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect([h.get("authorization"), h.get("x-tenant-id")]).toEqual(["Bearer iframe-token", "tenant-a"]);
  });

  it("rejects conflicting auth providers and missing identity before sending a tenant hint", async () => {
    expect(() => createPlatformClient({ baseUrl, getAccessToken: () => "token", getRequestContext: () => ({ accessToken: "token" }) })).toThrow("either getAccessToken or getRequestContext");
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => ({ accessToken: null, requestedTenantId: "tenant-a" }) });
    await expect(client.session.entry()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["", "tenant\r\nforged: role", "x".repeat(201)])("rejects invalid tenant header selection %j", async (requestedTenantId) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => ({ accessToken: "token", requestedTenantId }) });
    await expect(client.session.entry()).rejects.toThrow("requestedTenantId");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never resolves auth context or sends identity to public discovery", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({}));
    const getRequestContext = vi.fn(() => ({ accessToken: "token", requestedTenantId: "tenant-a" }));
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext });
    await client.platform.catalogue();
    expect(getRequestContext).not.toHaveBeenCalled();
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", headers: { Accept: "application/json" } });
  });

  it("cancels pending identity resolution promptly and never fetches when it finishes", async () => {
    const pending = deferred<RequestContext>();
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => pending.promise });
    const controller = new AbortController();
    const request = client.workspace.canvas({}, { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
    pending.resolve({ accessToken: "late-token", requestedTenantId: "old-tenant" });
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not call the token provider for an already aborted read", async () => {
    const getAccessToken = vi.fn(() => "token");
    const client = createPlatformClient({ baseUrl, getAccessToken });
    const controller = new AbortController();
    controller.abort();
    await expect(client.workspace.discovery({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(getAccessToken).not.toHaveBeenCalled();
  });

  it("snapshots the canvas body before token refresh and passes the abort signal to fetch", async () => {
    const pending = deferred<RequestContext>();
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({}));
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => pending.promise });
    const controller = new AbortController();
    const input = { projectionId: "cs", viewPath: "accounts" };
    const request = client.workspace.canvas(input, { signal: controller.signal });
    input.projectionId = "tam";
    pending.resolve({ accessToken: "token" });
    await request;
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body)).canvas.projectionId).toBe("cs");
    expect(fetch.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  });

  it("does not turn token or network errors into successful empty data", async () => {
    const error = new Error("identity unavailable");
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => Promise.reject(error) });
    await expect(client.session.entry()).rejects.toBe(error);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves cancellation while reading a response body", async () => {
    const controller = new AbortController();
    const response = json({});
    vi.spyOn(response, "json").mockImplementation(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
    const client = createPlatformClient({ baseUrl, fetch, getAccessToken: () => "token" });
    await expect(client.session.me({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});

it("requires a snapshotted expected workspace for Twin workflows and never sends authority", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(json({}));
  const context = { accessToken: "token-a", expectedWorkspaceId: "workspace-a" };
  const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => context });
  const response = client.twin.ask({ query: "Fixture" }); context.expectedWorkspaceId = "workspace-b"; await response;
  const headers = new Headers(fetch.mock.calls[0][1]?.headers); expect(headers.get("x-expected-workspace-id")).toBe("workspace-a"); expect(headers.has("x-workspace-id")).toBe(false);
  const missing = createPlatformClient({ baseUrl, fetch, getAccessToken: () => "token" }); await expect(missing.twin.ask({ query: "Fixture" })).rejects.toThrow("expectedWorkspaceId"); expect(fetch).toHaveBeenCalledOnce();
});
it.each(["", "workspace\r\nforged:role", "x".repeat(201)])("refuses invalid expected workspace %j", async expectedWorkspaceId => {
  const fetch = vi.fn<typeof globalThis.fetch>(); const client = createPlatformClient({ baseUrl, fetch, getRequestContext: () => ({ accessToken: "token", expectedWorkspaceId }) });
  await expect(client.twin.signals()).rejects.toThrow("expectedWorkspaceId"); expect(fetch).not.toHaveBeenCalled();
});
