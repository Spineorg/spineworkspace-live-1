import { describe, expect, it } from "vitest";
import {
  CUSTOMER_ZERO_TENANT_CONFIG,
  DEVELOPMENT_TENANT_CONFIG,
  LEGACY_MCP_POOL_CONNECTORS,
} from "./tenant-mcp-pool";

describe("tenant MCP pool connection references", () => {
  it("serves binding references and does not carry provider auth", () => {
    for (const config of [DEVELOPMENT_TENANT_CONFIG, CUSTOMER_ZERO_TENANT_CONFIG]) {
      expect(config.connectors.length).toBeGreaterThan(0);
      for (const connector of config.connectors) {
        expect(connector.connection_binding_id).toMatch(/^cnb_migrate_/);
        expect(connector).not.toHaveProperty("auth_type");
        expect(connector).not.toHaveProperty("config");
        expect(connector).not.toHaveProperty("scopes");
        expect(JSON.stringify(connector)).not.toMatch(/token|secret|api_key|oauth/i);
      }
    }
  });

  it("retains the legacy auth rows for classification and does not serve them", () => {
    expect(LEGACY_MCP_POOL_CONNECTORS).toHaveLength(5);
    const liveIds = new Set(
      [...DEVELOPMENT_TENANT_CONFIG.connectors, ...CUSTOMER_ZERO_TENANT_CONFIG.connectors].map(
        (connector) => connector.connector_id
      )
    );
    for (const legacy of LEGACY_MCP_POOL_CONNECTORS) {
      expect(liveIds.has(legacy.connector_id)).toBe(true);
      expect(legacy.auth_type).toBe("oauth");
    }
    expect(DEVELOPMENT_TENANT_CONFIG.connectors.map((connector) => connector.status)).toEqual([
      "pending",
      "pending",
    ]);
  });
});
