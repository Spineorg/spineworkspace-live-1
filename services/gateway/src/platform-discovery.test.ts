import { describe, expect, it, vi } from "vitest";

import {
  domainDisplayState,
  validateProjectionSnapshotResponse,
} from "@spineworkspace/projection-engine";

import { handleWorkspaceDiscovery } from "./platform-discovery";

function createDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (..._binds: unknown[]) => ({
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_integrations")) {
            return {
              results: [
                {
                  provider_config_key: "slack",
                  nango_connection_id: "tenant-a:slack-private",
                  status: "active",
                  metadata: "{}",
                },
                {
                  provider_config_key: "salesforce",
                  nango_connection_id: "tenant-a:salesforce-private",
                  status: "revoked",
                  metadata: "{}",
                },
              ],
            };
          }
          if (sql.includes("FROM spine_entity_links")) return { results: [] };
          return { results: [] };
        }),
        first: vi.fn(async () => {
          if (sql.includes("FROM tenant_spine_config")) {
            return {
              connected_connectors: JSON.stringify(["slack", "salesforce"]),
              schema_version: "v12",
              updated_at: "2026-08-06T00:00:00.000Z",
            };
          }
          if (sql.includes("FROM active_work_context")) return null;
          return null;
        }),
      }),
    })),
  };
}

describe("Workspace Discovery connected tools", () => {
  it("exposes only tools backed by currently activated connection routes", async () => {
    const connectorFetch = vi.fn();
    const env = {
      DB: createDb(),
      BFF: { fetch: vi.fn(async () => Response.json({ pending: 0, urgent: 0 })) },
      KNOWLEDGE: {
        fetch: vi.fn(async () => Response.json({ lastHydratedAt: "2026-08-06T00:00:00.000Z" })),
      },
      SPINE: {
        fetch: vi.fn(async () =>
          Response.json({
            success: true,
            count: 12,
            data: new Array(12).fill({ status: "available" }),
          })
        ),
      },
      CONNECTOR: { fetch: connectorFetch },
    };
    const response = await handleWorkspaceDiscovery(
      new Request("https://gateway.spineworkspace.com/api/v1/workspace/discovery", {
        headers: {
          "x-tenant-id": "tenant-a",
          "x-user-id": "user-a",
          // Verified scope, resolved by the Gateway from the session — the
          // envelope must echo this value, never derive `wsp_<tenant>`.
          "x-workspace-id": "ws_verified_01",
        },
      }),
      env as any
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.data.connectedTools).toEqual([
      {
        id: "slack",
        name: "Slack",
        status: "active",
        capabilityIds: ["slack.message.send"],
      },
    ]);
    expect(body.data.connectors).toMatchObject({
      available: 12,
      connected: 1,
      degraded: 0,
    });
    expect(body.data.capabilities).toEqual([
      { id: "slack.message.send", title: "Slack Message Send", access: "operate" },
    ]);
    expect(JSON.stringify(body)).not.toContain("salesforce-private");
    expect(JSON.stringify(body)).not.toContain("slack-private");
    expect(connectorFetch).not.toHaveBeenCalled();
  });

  it("reports the catalog count as unresolved when the registry is unavailable", async () => {
    const response = await handleWorkspaceDiscovery(
      new Request("https://gateway.spineworkspace.com/api/v1/workspace/discovery", {
        headers: {
          "x-tenant-id": "tenant-a",
          "x-user-id": "user-a",
          // Verified scope, resolved by the Gateway from the session — the
          // envelope must echo this value, never derive `wsp_<tenant>`.
          "x-workspace-id": "ws_verified_01",
        },
      }),
      {
        DB: createDb(),
        BFF: { fetch: vi.fn(async () => Response.json({ pending: 0, urgent: 0 })) },
        KNOWLEDGE: {
          fetch: vi.fn(async () => Response.json({ lastHydratedAt: "2026-08-06T00:00:00.000Z" })),
        },
        SPINE: { fetch: vi.fn(async () => new Response("down", { status: 503 })) },
        CONNECTOR: { fetch: vi.fn() },
      } as any
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.state).toBe("degraded");
    expect(body.errors.connectors).toMatch(/unresolved/);
  });

  it("emits a valid per-domain projection snapshot and never calls a domain current without an owner timestamp", async () => {
    const response = await handleWorkspaceDiscovery(
      new Request("https://gateway.spineworkspace.com/api/v1/workspace/discovery", {
        headers: {
          "x-tenant-id": "tenant-a",
          "x-user-id": "user-a",
          // Verified scope, resolved by the Gateway from the session — the
          // envelope must echo this value, never derive `wsp_<tenant>`.
          "x-workspace-id": "ws_verified_01",
        },
      }),
      {
        DB: createDb(),
        BFF: { fetch: vi.fn(async () => Response.json({ pending: 0, urgent: 0 })) },
        KNOWLEDGE: {
          fetch: vi.fn(async () => Response.json({ lastHydratedAt: "2026-08-06T00:00:00.000Z" })),
        },
        SPINE: { fetch: vi.fn(async () => Response.json({ success: true, count: 12 })) },
        CONNECTOR: { fetch: vi.fn() },
      } as any
    );
    const body = (await response.json()) as any;
    const snapshot = body.data.projectionSnapshot;

    expect(snapshot.contractVersion).toBe("projection-snapshot.v1");
    expect(snapshot.domains).toHaveLength(7);
    expect(validateProjectionSnapshotResponse(snapshot)).toEqual([]);

    // The knowledge hydration time is not an owner report; it must not make
    // any domain current.
    for (const domain of snapshot.domains) {
      expect(domainDisplayState(domain)).not.toBe("current");
      if (domain.coverage !== "covered") {
        expect(domain.confidence).toBe(0);
        expect(domain.score).toBeNull();
      }
    }
  });

  it("echoes the verified workspace id instead of deriving wsp_<tenant>", async () => {
    const response = await handleWorkspaceDiscovery(
      new Request("https://gateway.spineworkspace.com/api/v1/workspace/discovery", {
        headers: {
          "x-tenant-id": "tenant-a",
          "x-user-id": "user-a",
          "x-workspace-id": "ws_verified_01",
        },
      }),
      {
        DB: createDb(),
        BFF: { fetch: vi.fn(async () => Response.json({ pending: 0, urgent: 0 })) },
        KNOWLEDGE: {
          fetch: vi.fn(async () => Response.json({ lastHydratedAt: "2026-08-06T00:00:00.000Z" })),
        },
        SPINE: { fetch: vi.fn(async () => Response.json({ success: true, count: 12 })) },
        CONNECTOR: { fetch: vi.fn() },
      } as any
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(200);
    expect(body.workspaceId).toBe("ws_verified_01");
    expect(body.workspaceId).not.toBe("wsp_tenant-a");
    expect(JSON.stringify(body)).not.toContain("wsp_tenant-a");
    expect(body.data.projectionSnapshot).toBeDefined();
  });

  it("fails closed when the Gateway workspace scope is missing", async () => {
    const response = await handleWorkspaceDiscovery(
      new Request("https://gateway.spineworkspace.com/api/v1/workspace/discovery", {
        headers: { "x-tenant-id": "tenant-a", "x-user-id": "user-a" },
      }),
      {
        DB: createDb(),
        BFF: { fetch: vi.fn() },
        KNOWLEDGE: { fetch: vi.fn() },
        SPINE: { fetch: vi.fn() },
        CONNECTOR: { fetch: vi.fn() },
      } as any
    );
    const body = (await response.json()) as any;

    expect(response.status).toBe(401);
    expect(body.error).toBe("unresolved_principal");
    expect(body.detail).toContain("workspace scope");
  });
});
