import { describe, expect, it } from "vitest";

import type { ConnectionBinding } from "@spineworkspace/capability";
import { ConnectionBindingCanonicalStore, type NeonSqlFunction } from "./connection-binding-store";

interface SqlCall {
  text: string;
  values: unknown[];
}

function fakeSql(rows: Record<string, unknown>[] = []) {
  const calls: SqlCall[] = [];
  const sql: NeonSqlFunction = async (strings, ...values) => {
    const text = strings.join("?");
    calls.push({ text, values });
    if (/SELECT[\s\S]+FROM spine\.connection_binding/.test(text)) return rows;
    if (/UPDATE spine\.connection_binding/.test(text)) return [{ id: values[2] }];
    return [];
  };
  return { sql, calls };
}

const binding: ConnectionBinding = {
  id: "cnb_host_001",
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  host: "customer-host",
  provider: "salesforce",
  transport: "mcp",
  authorizationStatus: "active",
  grantedScopes: ["api", "crm:write"],
  discoveredAt: "2026-09-14T09:00:00.000Z",
  expiresAt: "2026-12-14T09:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: ["policy.crm.write"],
};

describe("ConnectionBindingCanonicalStore", () => {
  it("upserts only non-secret canonical binding lifecycle fields", async () => {
    const { sql, calls } = fakeSql();
    const store = new ConnectionBindingCanonicalStore(sql);

    await store.upsert(binding);

    const write = calls.find((call) => /INSERT INTO spine\.connection_binding/.test(call.text));
    expect(write).toBeDefined();
    expect(write?.values).toContain(binding.id);
    expect(write?.values).toContain(binding.authorizationStatus);
    expect(write?.values).toContain(binding.health);
    expect(write?.text.toLowerCase()).not.toContain("token");
    expect(write?.text.toLowerCase()).not.toContain("credential");
    expect(write?.text.toLowerCase()).not.toContain("secret");
  });

  it("maps separate authorization and operational-health axes from Neon", async () => {
    const { sql } = fakeSql([
      {
        id: binding.id,
        tenant_id: binding.tenantId,
        workspace_id: binding.workspaceId,
        host: binding.host,
        provider: binding.provider,
        transport: binding.transport,
        authorization_status: "revoked",
        granted_scopes: binding.grantedScopes,
        discovered_at: binding.discoveredAt,
        expires_at: binding.expiresAt,
        capability_version: binding.capabilityVersion,
        health: "healthy",
        policy_refs: binding.policyRefs,
      },
    ]);
    const store = new ConnectionBindingCanonicalStore(sql);

    const values = await store.listBindings({
      tenantId: binding.tenantId,
      workspaceId: binding.workspaceId,
    });

    expect(values).toHaveLength(1);
    expect(values[0]).toMatchObject({
      id: binding.id,
      authorizationStatus: "revoked",
      health: "healthy",
    });
  });

  it("scopes reads by tenant and workspace", async () => {
    const { sql, calls } = fakeSql();
    const store = new ConnectionBindingCanonicalStore(sql);

    await store.listBindings({ tenantId: "tenant_001", workspaceId: "workspace_001" });

    const read = calls.find((call) => /FROM spine\.connection_binding/.test(call.text));
    expect(read?.text).toMatch(/tenant_id\s*=\s*\?/);
    expect(read?.text).toMatch(/workspace_id\s*=\s*\?/);
    expect(read?.values.slice(0, 2)).toEqual(["tenant_001", "workspace_001"]);
  });

  it("revokes authorization without overloading operational health", async () => {
    const { sql, calls } = fakeSql();
    const store = new ConnectionBindingCanonicalStore(sql);

    const revoked = await store.revoke(binding.tenantId, binding.workspaceId, binding.id);

    expect(revoked).toBe(true);
    const write = calls.find((call) => /UPDATE spine\.connection_binding/.test(call.text));
    expect(write?.text).toContain("authorization_status = 'revoked'");
    expect(write?.text).not.toMatch(/health\s*=\s*'revoked'/);
  });
});
