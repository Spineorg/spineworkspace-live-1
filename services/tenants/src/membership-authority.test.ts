import { describe, expect, it } from "vitest";
import app from "./index";
import {
  assertionFor,
  createState,
  envFor,
  membershipRow,
  TEST_ASSERTION_SECRET,
} from "./test-harness";

const TENANT_A = "tenant-a";
const TENANT_B = "tenant-b";

describe("verified membership authority", () => {
  it("denies a second tenant's member reading the first tenant's membership", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_B, "user-b")] });
    const assertion = await assertionFor(TENANT_B, "user-b");

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("tenant_mismatch");
  });

  it("denies a forged x-tenant-id header even when the credential is valid", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      { headers: { "x-iw-gateway-assertion": assertion, "x-tenant-id": TENANT_B } },
      envFor(state)
    );

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("tenant_mismatch");
  });

  it("denies a forged x-user-id header", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      { headers: { "x-iw-gateway-assertion": assertion, "x-user-id": "user-b" } },
      envFor(state)
    );

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("principal_mismatch");
  });

  it("rejects an assertion signed with the wrong secret", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a", {}, "not-the-shared-secret");

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("credential_rejected");
  });

  it("rejects an expired assertion even though its signature is valid", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const past = Math.floor(Date.now() / 1000) - 120;
    const assertion = await assertionFor(TENANT_A, "user-a", {
      issuedAt: past - 60,
      expiresAt: past,
    });

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("credential_rejected");
  });

  it("reports identity_not_configured instead of inventing a session", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      {},
      envFor(state, { CONTEXT_GATEWAY_ASSERTION_SECRET: undefined })
    );

    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("identity_not_configured");
  });

  it("requires a credential when the identity authority is configured", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      {},
      envFor(state, {
        CONTEXT_GATEWAY_ASSERTION_SECRET: undefined,
        NEON_AUTH_URL: "https://auth.example.com",
      })
    );

    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("unauthenticated");
  });

  it("denies a principal with no active membership", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a", "owner", "revoked")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/users`,
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("membership_required");
  });

  it("honours the asserted tenant and reports every membership the principal holds", async () => {
    const state = createState({
      memberships: [membershipRow(TENANT_A, "user-a"), membershipRow(TENANT_B, "user-a")],
    });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      "/v1/memberships",
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { tenantId: string; memberships: unknown[] };
    expect(body.tenantId).toBe(TENANT_A);
    expect(body.memberships).toHaveLength(2);
  });

  it("denies an asserted tenant the principal does not belong to, even among several memberships", async () => {
    const state = createState({
      memberships: [membershipRow(TENANT_A, "user-a"), membershipRow(TENANT_B, "user-a")],
    });
    const assertion = await assertionFor("tenant-c", "user-a");

    const res = await app.request(
      "/v1/memberships",
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("tenant_mismatch");
  });

  it("resolves the effective actor for a single verified membership", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a", "admin")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      "/v1/memberships",
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.principalId).toBe("user-a");
    expect(body.tenantId).toBe(TENANT_A);
    expect(body.role).toBe("admin");
    expect(body.policyVersion).toBe("membership.v1");
    expect(body.memberships).toEqual([
      { tenantId: TENANT_A, membershipId: `mem-${TENANT_A}-user-a`, role: "admin", status: "active" },
    ]);
  });

  it("denies a member (non-admin) inviting another member", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a", "member")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      `/v1/tenants/${TENANT_A}/invitations`,
      {
        method: "POST",
        headers: { "x-iw-gateway-assertion": assertion, "content-type": "application/json" },
        body: JSON.stringify({ email: "new@example.com" }),
      },
      envFor(state)
    );

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("insufficient_role");
  });

  it("records a host consent decision and its audit row", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      "/v1/consent",
      {
        method: "POST",
        headers: { "x-iw-gateway-assertion": assertion, "content-type": "application/json" },
        body: JSON.stringify({
          clientId: "cli_chatgpt",
          host: "chatgpt.com",
          scopes: ["stripe.read"],
          decision: "granted",
        }),
      },
      envFor(state)
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { consent: Record<string, unknown>; auditId: string };
    expect(body.consent.decision).toBe("granted");
    expect(body.consent.tenantId).toBe(TENANT_A);
    expect(body.consent.policyVersion).toBe("membership.v1");
    expect(body.auditId).toMatch(/^aud_/);
    expect(state.consentInserts).toHaveLength(1);
    expect(state.audit).toHaveLength(1);
  });

  it("rejects a consent decision with no scopes", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      "/v1/consent",
      {
        method: "POST",
        headers: { "x-iw-gateway-assertion": assertion, "content-type": "application/json" },
        body: JSON.stringify({ clientId: "cli_chatgpt", scopes: [], decision: "granted" }),
      },
      envFor(state)
    );

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("scopes_required");
    expect(state.consentInserts).toHaveLength(0);
  });

  it("uses the configured policy version when the environment pins one", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      "/v1/memberships",
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state, { MEMBERSHIP_POLICY_VERSION: "membership.v2" })
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as { policyVersion: string }).policyVersion).toBe("membership.v2");
  });

  it("keeps the shared assertion secret out of the response", async () => {
    const state = createState({ memberships: [membershipRow(TENANT_A, "user-a")] });
    const assertion = await assertionFor(TENANT_A, "user-a");

    const res = await app.request(
      "/v1/memberships",
      { headers: { "x-iw-gateway-assertion": assertion } },
      envFor(state)
    );

    expect(await res.text()).not.toContain(TEST_ASSERTION_SECRET);
  });
});
