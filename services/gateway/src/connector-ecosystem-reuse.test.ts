import { describe, expect, it } from "vitest";

import {
  allowsFreshConnectorAuthorize,
  findReusableConnectorEcosystem,
} from "./connector-ecosystem-reuse";

function mockDb(state: {
  integrations?: Array<{
    provider_config_key: string;
    nango_connection_id: string | null;
    status: string;
  }>;
  connections?: Array<{
    id: string;
    provider: string;
    status: string;
    owner_actor_id?: string | null;
  }>;
}) {
  return {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes("tenant_integrations")) {
                const tenantId = binds[0];
                const key = String(binds[1]).toLowerCase();
                const row = state.integrations?.find(
                  (r) => r.provider_config_key.toLowerCase() === key
                );
                return (row as T) ?? null;
              }
              return null;
            },
            async all<T>() {
              if (sql.includes("tenant_connections")) {
                const key = String(binds[1]).toLowerCase();
                const rows =
                  state.connections?.filter((r) => r.provider.toLowerCase() === key) ?? [];
                return { results: rows as T[] };
              }
              return { results: [] as T[] };
            },
          };
        },
      };
    },
  };
}

describe("connector ecosystem reuse", () => {
  it("returns managed host projection without re-oauth", async () => {
    const db = mockDb({
      integrations: [
        {
          provider_config_key: "github",
          nango_connection_id: "managed:claude:github",
          status: "active",
        },
      ],
    });
    const reuse = await findReusableConnectorEcosystem(db as any, "t1", "github");
    expect(reuse?.origin).toBe("managed");
    expect(reuse?.resolutionPath).toBe("iw_spine_continuity");
  });

  it("returns capability fabric healthy connection", async () => {
    const db = mockDb({
      connections: [{ id: "conn-1", provider: "slack", status: "healthy" }],
    });
    const reuse = await findReusableConnectorEcosystem(db as any, "t1", "slack");
    expect(reuse?.connectionRef).toBe("conn-1");
    expect(reuse?.resolutionPath).toBe("adk_orchestrator");
  });

  it("does not reuse an expired, revoked, degraded, or pending managed connection", async () => {
    for (const status of ["expired", "revoked", "pending", "degraded"]) {
      const db = mockDb({
        integrations: [
          {
            provider_config_key: "github",
            nango_connection_id: "managed:claude:github",
            status,
          },
        ],
      });
      const reuse = await findReusableConnectorEcosystem(db as any, "t1", "github");
      expect(reuse).toBeNull();
    }
  });

  it("allowsFreshConnectorAuthorize only for disconnected states", () => {
    expect(allowsFreshConnectorAuthorize("revoked")).toBe(true);
    expect(allowsFreshConnectorAuthorize("connected")).toBe(false);
    expect(allowsFreshConnectorAuthorize("active")).toBe(false);
  });
});
