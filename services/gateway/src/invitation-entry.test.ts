import { beforeEach, expect, it, vi } from "vitest";
import { handleInvitationEntry } from "./invitation-entry";
const verify = vi.hoisted(() => vi.fn());
vi.mock("@spineworkspace/types", async (original) => ({
  ...(await original<typeof import("@spineworkspace/types")>()),
  verifyNeonAuthJwt: verify,
}));
const fetchOwner = vi.fn(),
  env = { NEON_AUTH_URL: "https://auth.fixture.test/neon", TENANTS: { fetch: fetchOwner } };
beforeEach(() => {
  verify
    .mockReset()
    .mockResolvedValue({
      sub: "verified-user",
      email: "invited@example.test",
      emailVerified: true,
    });
  fetchOwner
    .mockReset()
    .mockResolvedValue(
      Response.json({
        ok: true,
        principalId: "verified-user",
        invitation: {
          reviewHash: "a".repeat(64),
          id: "mem",
          tenantId: "tenant-a",
          tenantName: "Organization",
          email: "invited@example.test",
          role: "member",
          accepted: false,
        },
      })
    );
});
function call(
  path = "preview",
  headers: Record<string, string> = { authorization: "Bearer issuer.fixture.jwt" },
  method = "POST"
) {
  return handleInvitationEntry(
    new Request(`https://gateway.fixture.test/api/v1/invitations/${path}`, {
      method,
      headers,
      body: method === "POST" ? JSON.stringify({ token: "invitation-fixture" }) : undefined,
    }),
    env
  );
}
it.each([
  null,
  { sub: "user", email: "invited@example.test" },
  { sub: "user", email: "invited@example.test", emailVerified: false },
])("rejects identity or unverified email before owner forwarding (%j)", async (claims) => {
  verify.mockResolvedValue(claims);
  expect((await call()).status).toBe(claims ? 403 : 401);
  expect(fetchOwner).not.toHaveBeenCalled();
});
it("accepts a verified invitee without inventing current tenant membership and strips every caller authority header", async () => {
  expect(
    (
      await call("preview", {
        authorization: "Bearer issuer.fixture.jwt",
        "x-user-id": "forged",
        "x-tenant-id": "foreign",
        "x-iw-gateway-assertion": "forged",
        "x-user-email": "forged@example.test",
      })
    ).status
  ).toBe(200);
  const request = fetchOwner.mock.calls[0][0] as Request;
  expect([...request.headers.keys()].sort()).toEqual(["authorization", "content-type"]);
  expect(new URL(request.url).pathname).toBe("/v1/invitations/preview");
  expect(await request.json()).toEqual({ token: "invitation-fixture" });
});
it.each(["accept-extra", "preview/other", "preview?tenant_id=foreign"])(
  "rejects paths outside exact entry %s",
  async (path) => {
    expect((await call(path)).status).toBe(404);
    expect(fetchOwner).not.toHaveBeenCalled();
  }
);
it("requires bearer and POST, never API key or host header identity", async () => {
  expect(
    (await call("preview", { "x-api-key": "fixture", "cf-access-jwt-assertion": "fixture" })).status
  ).toBe(401);
  expect((await call("preview", { authorization: "Bearer fixture" }, "GET")).status).toBe(405);
  expect(fetchOwner).not.toHaveBeenCalled();
});
it("rejects a foreign identity in owner preview", async () => {
  fetchOwner.mockResolvedValue(Response.json({ ok: true, principalId: "another", invitation: {} }));
  expect((await call()).status).toBe(502);
});
it("returns explicit owner denial without internal details", async () => {
  fetchOwner.mockResolvedValue(
    Response.json({ code: "invitation_expired", message: "internal details" }, { status: 410 })
  );
  const response = await call("accept");
  expect(response.status).toBe(410);
  expect(await response.json()).toEqual({ error: "invitation_expired" });
});
it("sanitizes successful accept readback and requires exact principal", async () => {
  fetchOwner.mockResolvedValue(
    Response.json({
      ok: true,
      membership: {
        id: "mem",
        tenantId: "tenant-a",
        principalId: "verified-user",
        email: "invited@example.test",
        role: "member",
        status: "active",
        token: "do-not-forward",
      },
      auditId: "aud_fixture",
      internal: "do-not-forward",
    })
  );
  const response = await call("accept");
  expect(response.status).toBe(200);
  expect(JSON.stringify(await response.json())).not.toContain("do-not-forward");
});
