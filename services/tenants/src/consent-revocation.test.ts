import { describe, expect, it } from "vitest";
import app from "./index";
import { assertionFor, createState, envFor, membershipRow } from "./test-harness";

const TENANT_A = "tenant-a";

async function post(path: string, body: unknown, assertion: string, state: ReturnType<typeof createState>) {
  return app.request(
    path,
    {
      method: "POST",
      headers: { "x-iw-gateway-assertion": assertion, "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    envFor(state)
  );
}

describe("consent revocation", () => {
  it("stamps revoked_at on earlier grants and audits the revocation", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a", { method: "POST", path: "/v1/consent" });

    const res = await post(
      "/v1/consent",
      { clientId: "host-1", decision: "revoked", scopes: ["continuity:human"] },
      assertion,
      state
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { consent: { revokedAt: string | null }; auditId: string };
    expect(body.consent.revokedAt).not.toBeNull();
    expect(state.updates.some((u) => u.sql.startsWith("UPDATE host_consent_records"))).toBe(true);
    expect(state.audit.length).toBeGreaterThan(0);
  });

  it("rejects an expiry it cannot parse instead of storing an unbounded grant", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a", { method: "POST", path: "/v1/consent" });

    const res = await post(
      "/v1/consent",
      { clientId: "host-1", decision: "granted", scopes: ["continuity:human"], expiresAt: "soon" },
      assertion,
      state
    );

    expect(res.status).toBe(400);
    expect(state.consentInserts).toHaveLength(0);
  });
});

describe("continuity decision route", () => {
  const decide = (state: ReturnType<typeof createState>, body: unknown, userId = "user-a") =>
    assertionFor(TENANT_A, userId, { method: "POST", path: "/v1/continuity/decide" }).then((assertion) =>
      post("/v1/continuity/decide", body, assertion, state)
    );

  it("blocks and audits a request for another tenant's record", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });

    const res = await decide(state, { scope: "org", operation: "read", recordTenantId: "tenant-b" });

    expect(res.status).toBe(403);
    expect(((await res.json()) as { outcome: string }).outcome).toBe("blocked");
    expect(state.audit.length).toBe(1);
  });

  it("takes the tenant from the verified authority, not the body", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });

    const res = await decide(state, {
      scope: "org",
      operation: "read",
      recordTenantId: TENANT_A,
      tenantId: "tenant-b",
    });

    expect(res.status).toBe(200);
    expect(((await res.json()) as { tenantId: string }).tenantId).toBe(TENANT_A);
  });

  it("fails closed with a non-2xx status for a malformed body", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });

    const res = await decide(state, { scope: "org" });

    expect(res.status).toBe(403);
    expect(((await res.json()) as { outcome: string }).outcome).toBe("indeterminate");
  });

  it("denies a principal with no membership", async () => {
    const state = createState({ memberships: [] });

    const res = await decide(state, { scope: "org", operation: "read", recordTenantId: TENANT_A });

    expect([401, 403]).toContain(res.status);
  });
});
