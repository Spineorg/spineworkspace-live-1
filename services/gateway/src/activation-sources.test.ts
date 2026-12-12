import { describe, expect, it, vi } from "vitest";
import { activationConnectionPorts } from "./activation-sources";

const tenantId = "tenant-a";
const workspaceId = "workspace-a";
const id = "workspace-connection";
const grant = {
  tenantId, connectionId: id, grantId: "grant-a", status: "active",
  scopes: ["crm.objects.companies.read"],
};
const connection = {
  connectionId: id, tenantId, workspaceId, displayName: "HubSpot fixture",
  owner: { kind: "tenant" }, health: "healthy", authorizationStatus: "active",
  facts: { connected: { state: "yes" }, executable: { state: "yes" } },
  grants: [grant,
    { ...grant, grantId: "grant-b", scopes: ["revoked"], revokedAt: "2026-01-01" },
    { ...grant, grantId: "grant-c", scopes: ["expired"], expiresAt: "2000-01-01" }],
  capabilityRoutes: [{ connectionId: id, capabilityId: "crm.account.read", enabled: true }],
};

describe("activation Marketplace owner adapter", () => {
  it("selects exact shared workspace records and currently active grant scopes", async () => {
    const fetch = vi.fn(async (request: Request) => {
      expect(request.headers.get("x-tenant-id")).toBe(tenantId);
      expect(request.headers.get("x-workspace-id")).toBe(workspaceId);
      return Response.json({ data: [
        connection, { ...connection, workspaceId: "workspace-b" },
        { ...connection, owner: { kind: "user" } },
        { ...connection, authorizationStatus: "revoked" },
      ] });
    });
    const owner = activationConnectionPorts({ fetch } as unknown as Fetcher);
    expect(await owner.listConnectionSources(tenantId, workspaceId, "actor-a")).toEqual([
      expect.objectContaining({ id, grantedScopes: [grant.scopes[0]], grantIds: [grant.grantId], capabilityIds: ["crm.account.read"] }),
    ]);
  });

  it("does not trust a connection ID substituted by the upstream response", async () => {
    const fetch = vi.fn(async () => Response.json({ data: connection }));
    const owner = activationConnectionPorts({ fetch } as unknown as Fetcher);
    expect(await owner.readConnectionSource(tenantId, workspaceId, "actor-a", "different-id")).toBeNull();
    await expect(activationConnectionPorts(undefined).listConnectionSources(tenantId, workspaceId, "actor-a")).rejects.toThrow("activation_sources_unavailable");
  });
});

it("accepts only an explicit authority attestation for the workspace HubSpot binding", async () => {
  const authority = {
    kind: "integration-manager",
    evidenceRef: `nango:hubspot:${tenantId}`,
    confirmedAt: "2026-01-01T00:00:00.000Z",
  };
  const fetch = vi.fn(async () => Response.json({ data: { ...connection, provider: "hubspot", authority } }));
  const owner = activationConnectionPorts({ fetch } as unknown as Fetcher);
  const read = () => owner.readConnectionSource(tenantId, workspaceId, "actor-a", id);
  expect((await read())?.hydrationBinding).toEqual({
    id: authority.evidenceRef, confirmedAt: authority.confirmedAt,
  });
  for (const mismatch of [
    { evidenceRef: "nango:hubspot:other-tenant" },
    { kind: "host" },
    { confirmedAt: "2099-01-01T00:00:00.000Z" },
  ]) {
    fetch.mockResolvedValueOnce(Response.json({
      data: { ...connection, provider: "hubspot", authority: { ...authority, ...mismatch } },
    }));
    expect((await read())?.hydrationBinding).toBeUndefined();
  }
});
