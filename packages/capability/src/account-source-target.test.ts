import { describe, expect, it } from "vitest";
import {
  resolveAccountSourceTarget,
  workspaceConnectionFromConnection,
  workspaceConnectionFromHostBinding,
  type AccountSourceLinkRef,
  type AccountSourceTargetRequest,
  type WorkspaceSourceConnection,
} from "./account-source-target";
import type { Connection, ConnectionBinding } from "./contracts";

const TENANT = "tenant_001";
const SALES = "ws_sales";
const SUCCESS = "ws_account_success";

const salesforceLink: AccountSourceLinkRef = {
  accountId: "acct_acme",
  tenantId: TENANT,
  provider: "salesforce",
  providerAccountId: "00D000000000001",
  connectionBindingId: "cb_sf",
  sourceType: "account",
  sourceId: "001ABC",
  state: "confirmed",
};
const hubspotLink: AccountSourceLinkRef = {
  accountId: "acct_acme",
  tenantId: TENANT,
  provider: "hubspot",
  providerAccountId: "portal_4411",
  connectionBindingId: "cb_hs",
  sourceType: "company",
  sourceId: "99821",
  state: "confirmed",
};
const stripeLink: AccountSourceLinkRef = {
  accountId: "acct_acme",
  tenantId: TENANT,
  provider: "stripe",
  connectionBindingId: "cb_stripe",
  sourceType: "customer",
  sourceId: "cus_123",
  state: "confirmed",
};

const connection = (
  bindingId: string,
  provider: string,
  workspaceId: string,
  overrides: Partial<WorkspaceSourceConnection> = {}
): WorkspaceSourceConnection => ({
  bindingId,
  tenantId: TENANT,
  workspaceId,
  provider,
  unusableReason: null,
  ...overrides,
});

const request = (
  overrides: Partial<AccountSourceTargetRequest> = {}
): AccountSourceTargetRequest => ({
  tenantId: TENANT,
  workspaceId: SALES,
  accountId: "acct_acme",
  capabilityId: "crm.account.update",
  eligibleProviders: ["salesforce"],
  sourceLinks: [salesforceLink, stripeLink],
  connections: [connection("cb_sf", "salesforce", SALES)],
  ...overrides,
});

describe("a write is addressed to the canonical account", () => {
  it("resolves the account to its source record and the workspace's connection", () => {
    expect(resolveAccountSourceTarget(request())).toEqual({
      status: "resolved",
      target: {
        accountId: "acct_acme",
        capabilityId: "crm.account.update",
        provider: "salesforce",
        sourceType: "account",
        sourceId: "001ABC",
        connectionBindingId: "cb_sf",
        alternateBindingIds: [],
      },
    });
  });

  it("reaches the same record through another workspace's own connection", () => {
    const resolution = resolveAccountSourceTarget(
      request({
        workspaceId: SUCCESS,
        connections: [
          connection("cb_sf_as", "salesforce", SUCCESS, { providerAccountId: "00D000000000001" }),
        ],
      })
    );
    expect(resolution).toMatchObject({
      status: "resolved",
      target: { sourceId: "001ABC", connectionBindingId: "cb_sf_as" },
    });
  });

  it("offers every usable connection to the same record, in the caller's order", () => {
    const resolution = resolveAccountSourceTarget(
      request({
        connections: [
          connection("cb_sf_host", "salesforce", SALES, { providerAccountId: "00D000000000001" }),
          connection("cb_sf", "salesforce", SALES),
        ],
      })
    );
    expect(resolution).toMatchObject({
      status: "resolved",
      target: { connectionBindingId: "cb_sf_host", alternateBindingIds: ["cb_sf"] },
    });
  });
});

describe("it fails closed", () => {
  it("never writes through a link that is not confirmed", () => {
    for (const state of ["suggested", "ambiguous", "rejected", "split_required"] as const) {
      expect(
        resolveAccountSourceTarget(request({ sourceLinks: [{ ...salesforceLink, state }] }))
      ).toEqual({ status: "unresolved", reason: "account_has_no_confirmed_source" });
    }
  });

  it("ignores another tenant's or another account's links", () => {
    expect(
      resolveAccountSourceTarget(
        request({
          sourceLinks: [
            { ...salesforceLink, tenantId: "tenant_002" },
            { ...salesforceLink, accountId: "acct_other" },
          ],
        })
      )
    ).toEqual({ status: "unresolved", reason: "account_has_no_confirmed_source" });
  });

  it("reports when no linked source can perform the capability", () => {
    expect(resolveAccountSourceTarget(request({ sourceLinks: [stripeLink] }))).toEqual({
      status: "unresolved",
      reason: "no_eligible_source_for_capability",
    });
  });

  it("does not guess between two eligible sources", () => {
    const both = request({
      eligibleProviders: ["salesforce", "hubspot"],
      sourceLinks: [salesforceLink, hubspotLink],
      connections: [
        connection("cb_sf", "salesforce", SALES),
        connection("cb_hs", "hubspot", SALES),
      ],
    });
    expect(resolveAccountSourceTarget(both)).toEqual({
      status: "unresolved",
      reason: "ambiguous_source_target",
    });
    expect(
      resolveAccountSourceTarget({ ...both, authoritativeProvider: "salesforce" })
    ).toMatchObject({ status: "resolved", target: { provider: "salesforce" } });
  });

  it("treats the same record seen through two connections as one target", () => {
    const twice = request({
      sourceLinks: [salesforceLink, { ...salesforceLink, connectionBindingId: "cb_sf_host" }],
    });
    expect(resolveAccountSourceTarget(twice)).toMatchObject({ status: "resolved" });
  });

  it("stops when the workspace has no connection to the source", () => {
    expect(
      resolveAccountSourceTarget(
        request({ workspaceId: SUCCESS, connections: [connection("cb_zd", "zendesk", SUCCESS)] })
      )
    ).toEqual({ status: "unresolved", reason: "no_connection_in_workspace" });
    // A connection held by a different workspace does not count.
    expect(resolveAccountSourceTarget(request({ workspaceId: SUCCESS }))).toEqual({
      status: "unresolved",
      reason: "no_connection_in_workspace",
    });
  });

  it("does not fall through to another provider when the connection is unusable", () => {
    const resolution = resolveAccountSourceTarget(
      request({
        eligibleProviders: ["salesforce", "hubspot"],
        authoritativeProvider: "salesforce",
        sourceLinks: [salesforceLink, hubspotLink],
        connections: [
          connection("cb_sf", "salesforce", SALES, {
            unusableReason: "host_authorization_revoked",
          }),
          connection("cb_hs", "hubspot", SALES),
        ],
      })
    );
    expect(resolution).toEqual({
      status: "unresolved",
      reason: "connection_unusable",
      connectionReasons: ["host_authorization_revoked"],
    });
  });
});

describe("connections come from the Connection Fabric's own records", () => {
  const hostBinding: ConnectionBinding = {
    id: "cb_sf",
    tenantId: TENANT,
    workspaceId: SALES,
    host: "customer-host",
    provider: "salesforce",
    transport: "mcp",
    authorizationStatus: "active",
    grantedScopes: ["crm:write"],
    discoveredAt: "2026-11-13T00:00:00.000Z",
    capabilityVersion: "1",
    health: "healthy",
    policyRefs: [],
  };
  const managed: Connection = {
    id: "conn_sf",
    tenantId: TENANT,
    workspaceId: SALES,
    connectorId: "managed-runtime",
    connectionType: "managed_action_runtime",
    provider: "salesforce",
    grantedScopes: ["crm:write"],
    status: "healthy",
  };

  it("carries a host binding's own usability verdict", () => {
    expect(workspaceConnectionFromHostBinding(hostBinding)?.unusableReason).toBeNull();
    expect(
      workspaceConnectionFromHostBinding({ ...hostBinding, authorizationStatus: "revoked" })
        ?.unusableReason
    ).toBe("host_authorization_revoked");
    expect(workspaceConnectionFromHostBinding({ ...hostBinding, provider: undefined })).toBeNull();
  });

  it("carries a managed connection's own usability verdict", () => {
    expect(workspaceConnectionFromConnection(managed, "00D000000000001")).toEqual({
      bindingId: "conn_sf",
      tenantId: TENANT,
      workspaceId: SALES,
      provider: "salesforce",
      providerAccountId: "00D000000000001",
      unusableReason: null,
    });
    expect(
      workspaceConnectionFromConnection({ ...managed, status: "expired" }).unusableReason
    ).toBe("connection_expired");
  });

  it("resolves a write through a host-connected or a direct connection alike", () => {
    const viaHost = workspaceConnectionFromHostBinding(hostBinding);
    const viaManaged = workspaceConnectionFromConnection(managed, "00D000000000001");
    for (const connections of [[viaHost as WorkspaceSourceConnection], [viaManaged]]) {
      expect(resolveAccountSourceTarget(request({ connections }))).toMatchObject({
        status: "resolved",
        target: { accountId: "acct_acme", sourceId: "001ABC" },
      });
    }
  });
});
