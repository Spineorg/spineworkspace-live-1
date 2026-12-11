import { describe, expect, it } from "vitest";
import type { Connection, ConnectionBinding } from "./contracts";
import {
  bindingAuthorityFromConnection,
  bindingAuthorityFromHostBinding,
  bindingAuthorityIsUsable,
} from "./binding-authority";

const connection: Connection = {
  id: "conn_001",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  connectorId: "managed-runtime",
  connectionType: "managed_action_runtime",
  provider: "crm",
  grantedScopes: ["crm:write"],
  status: "healthy",
};

const hostBinding: ConnectionBinding = {
  id: "cnb_001",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  host: "customer-host",
  provider: "crm",
  transport: "mcp",
  authorizationStatus: "active",
  grantedScopes: ["crm:write"],
  discoveredAt: "2026-09-14T00:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: [],
};

describe("execution binding authority", () => {
  it.each(["", "invalid-date"])("refuses malformed host expiration %s", expiresAt => {
    expect(bindingAuthorityIsUsable(bindingAuthorityFromHostBinding({ ...hostBinding, expiresAt }))).toBe(false);
  });
  it("projects operational connections without changing their lifecycle vocabulary", () => {
    const authority = bindingAuthorityFromConnection(connection);
    expect(authority).toEqual({
      kind: "operational_connection",
      id: connection.id,
      tenantId: connection.tenantId,
      workspaceId: connection.workspaceId,
      grantedScopes: connection.grantedScopes,
      status: "healthy",
    });
    expect(bindingAuthorityIsUsable(authority)).toBe(true);
  });

  it("projects host ConnectionBinding without coercing it into Connection", () => {
    const authority = bindingAuthorityFromHostBinding(hostBinding);
    expect(authority).toEqual({
      kind: "host_binding",
      id: hostBinding.id,
      tenantId: hostBinding.tenantId,
      workspaceId: hostBinding.workspaceId,
      grantedScopes: hostBinding.grantedScopes,
      authorizationStatus: "active",
      health: "healthy",
      expiresAt: undefined,
    });
    expect(bindingAuthorityIsUsable(authority)).toBe(true);
  });

  it("fails closed for revoked host authorization", () => {
    const authority = bindingAuthorityFromHostBinding({
      ...hostBinding,
      authorizationStatus: "revoked",
    });
    expect(bindingAuthorityIsUsable(authority)).toBe(false);
  });

  it("fails closed for degraded operational connections", () => {
    const authority = bindingAuthorityFromConnection({ ...connection, status: "degraded" });
    expect(bindingAuthorityIsUsable(authority)).toBe(false);
  });
});
