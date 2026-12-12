import { describe, expect, it, vi } from "vitest";

import { handleHostReport, handleNangoCallback, routeIntegrationRequest } from "./integrations";

function createDb() {
  const updates: string[] = [];
  return {
    updates,
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => ({
        run: vi.fn(async () => {
          if (sql.includes("UPDATE tenant_integrations SET status")) {
            updates.push(String(binds[0]));
          }
          return { success: true };
        }),
      }),
    })),
  };
}

describe("customer authorize retirement", () => {
  it("returns 410 even when a legacy broker secret is configured", async () => {
    const response = await routeIntegrationRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/integrations/slack/authorize", {
        method: "POST",
        body: JSON.stringify({ force_reconnect: true }),
        headers: { "content-type": "application/json" },
      }),
      { NANGO_SECRET_KEY: "should-not-be-used" } as any,
      { userId: "user-1", tenantId: "tenant-1", role: "admin", permissions: ["connector:create"] },
    );

    expect(response.status).toBe(410);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.error).toBe("own_connections_retired");
    expect(body.provider).toBe("slack");
    expect(body.authorization_url).toBeUndefined();
  });
});

describe("Nango callback activation", () => {
  it("keeps a connection pending when live verification is unavailable", async () => {
    const db = createDb();
    const response = await handleNangoCallback(
      new Request(
        "https://gateway.spineworkspace.com/api/v1/integrations/callback?connectionId=tenant-a%3Aslack&providerConfigKey=slack"
      ),
      {
        DB: db,
        APP_URL: "https://app.spineworkspace.com",
      } as any
    );

    expect(response.status).toBe(302);
    expect(db.updates).toEqual(["pending"]);
    expect(response.headers.get("location")).toBe(
      "https://app.spineworkspace.com/integrations?pending=slack"
    );
  });
});
