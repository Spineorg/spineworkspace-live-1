import { beforeEach, expect, it, vi } from "vitest";
const broker = vi.hoisted(() => vi.fn());
vi.mock("./lib/nango", () => ({
  getConnectionDetails: broker,
  toNangoIntegrationId: (s: string) => s,
}));
import { resolveBoundSync, SyncBindingDenied } from "./bound-sync";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  provider: "hubspot",
  connectionId: "nango:hubspot:tenant-a",
};
const first = vi.fn();
const bind = vi.fn(() => ({ first }));
const env = {
  EDGE_DB: { prepare: () => ({ bind }) } as unknown as D1Database,
  NANGO_SECRET_KEY: "test-only",
};
beforeEach(() => {
  vi.clearAllMocks();
  first.mockResolvedValue({ id: scope.connectionId });
  broker.mockResolvedValue({
    connection_id: "tenant-a",
    provider_config_key: "hubspot",
    credentials: { access_token: "fixture" },
    metadata: { account: "a" },
  });
});
it("pins credentials to the authorized tenant, workspace and connection", async () => {
  expect(await resolveBoundSync(env, scope)).toEqual({
    accessToken: "fixture",
    metadata: { account: "a" },
  });
  expect(bind).toHaveBeenCalledWith(
    scope.connectionId,
    "tenant-a",
    "workspace-a",
    "hubspot",
    "hubspot"
  );
});
it("does not resolve credentials for missing or revoked bindings", async () => {
  first.mockResolvedValue(null);
  await expect(resolveBoundSync(env, scope)).rejects.toBeInstanceOf(SyncBindingDenied);
  expect(broker).not.toHaveBeenCalled();
});
it.each([{ tenantId: "tenant-b" }, { workspaceId: "" }, { connectionId: "managed:host:hubspot" }])(
  "rejects a mismatched scope %j",
  async (change) => {
    await expect(resolveBoundSync(env, { ...scope, ...change })).rejects.toBeInstanceOf(
      SyncBindingDenied
    );
    expect(broker).not.toHaveBeenCalled();
  }
);
it("rejects a broker response for another account", async () => {
  broker.mockResolvedValue({
    connection_id: "tenant-b",
    provider_config_key: "hubspot",
    credentials: { access_token: "foreign" },
  });
  await expect(resolveBoundSync(env, scope)).rejects.toBeInstanceOf(SyncBindingDenied);
});
it("keeps outages retryable instead of treating them as revoked permission", async () => {
  broker.mockRejectedValue(new Error("upstream unavailable"));
  await expect(resolveBoundSync(env, scope)).rejects.not.toBeInstanceOf(SyncBindingDenied);
  await expect(
    resolveBoundSync({ ...env, NANGO_SECRET_KEY: undefined }, scope)
  ).rejects.not.toBeInstanceOf(SyncBindingDenied);
});

it("attests only the exact workspace binding with read scope in both the registry and token", async () => {
  const revision = "2026-11-09T00:00:00.000Z";
  const credentials = {
    access_token: "fixture",
    raw: { scopes: ["crm.objects.companies.read"] },
  };
  const details = { connection_id: scope.tenantId, provider_config_key: "hubspot", credentials };
  broker.mockResolvedValue(details);
  first.mockResolvedValue({ company_read: 1, binding_revision: revision });
  expect((await resolveBoundSync(env, scope)).workspaceHydration).toEqual({
    workspaceId: scope.workspaceId, bindingId: scope.connectionId, bindingRevision: revision,
  });
  broker.mockResolvedValue({ ...details, credentials: { ...credentials, raw: { scopes: [] } } });
  expect((await resolveBoundSync(env, scope)).workspaceHydration).toBeUndefined();
  broker.mockResolvedValue(details);
  first.mockResolvedValue({ company_read: 0, binding_revision: revision });
  expect((await resolveBoundSync(env, scope)).workspaceHydration).toBeUndefined();
  broker.mockResolvedValue({ ...details, tags: { spine_connection_mode: "personal" } });
  await expect(resolveBoundSync(env, scope)).rejects.toBeInstanceOf(SyncBindingDenied);
});
