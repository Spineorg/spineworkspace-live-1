import { describe, expect, it } from "vitest";
import app from "./index";
import { assertionFor, createState, envFor, membershipRow } from "./test-harness";

/**
 * The shared D1 database can hold either membership shape:
 * - tenants-service shape (0001 + 0011): has avatar_url
 * - gateway-auth shape (016 + 023): no avatar_url
 * The user-list read must succeed and keep its contract on both.
 *
 * The read is now behind verified membership authority, so each case presents
 * a signed Gateway assertion for an active member of the requested tenant.
 */
const TENANT = "tenant-a";

async function listUsers(rows: Record<string, unknown>[]) {
  const state = createState({
    memberships: [membershipRow(TENANT, "user-1"), ...rows],
  });
  const assertion = await assertionFor(TENANT, "user-1");
  return app.request(
    `/v1/tenants/${TENANT}/users`,
    { headers: { "x-iw-gateway-assertion": assertion } },
    envFor(state)
  );
}

describe("GET /v1/tenants/:tenantId/users", () => {
  it("returns users from the tenants-service shape, including avatar_url", async () => {
    const res = await listUsers([
      {
        id: "mem-1",
        tenant_id: TENANT,
        principal_id: "user-1",
        email: "p@example.com",
        name: "P",
        avatar_url: "https://cdn.example/p.png",
        role: "owner",
        status: "active",
        metadata: "{}",
        created_at: "2026-10-08T00:00:00Z",
      },
    ]);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: Array<Record<string, unknown>> };
    const row = body.users.find((user) => user.id === "mem-1");
    expect(row?.avatar_url).toBe("https://cdn.example/p.png");
    expect(row?.metadata).toEqual({});
  });

  it("returns users from the gateway-auth shape with avatar_url null", async () => {
    const res = await listUsers([
      {
        id: "mem-1",
        tenant_id: TENANT,
        principal_id: "user-1",
        email: "p@example.com",
        name: "P",
        role: "owner",
        status: "active",
        metadata: "{}",
        created_at: "2026-10-08T00:00:00Z",
      },
    ]);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { users: Array<Record<string, unknown>> };
    const row = body.users.find((user) => user.id === "mem-1");
    expect(row?.avatar_url).toBe(null);
  });

  it("denies the read without a verified credential", async () => {
    const state = createState({ memberships: [membershipRow(TENANT, "user-1")] });
    const res = await app.request(
      `/v1/tenants/${TENANT}/users`,
      {},
      envFor(state, { CONTEXT_GATEWAY_ASSERTION_SECRET: undefined })
    );

    expect(res.status).toBe(503);
  });
});
