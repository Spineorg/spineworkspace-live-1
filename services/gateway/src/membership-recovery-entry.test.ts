import { beforeEach, expect, it, vi } from "vitest";
import { handleMembershipRecoveryEntry } from "./membership-recovery-entry";
const verify = vi.hoisted(() => vi.fn());
vi.mock("@spineworkspace/types", async (original) => ({
  ...(await original<typeof import("@spineworkspace/types")>()),
  verifyNeonAuthJwt: verify,
}));
const fetchOwner = vi.fn(),
  env = { NEON_AUTH_URL: "https://auth.fixture.test/neon", TENANTS: { fetch: fetchOwner } };
const body = { approval: "eyJzY2hlbWEiOiJ4In0", signature: "c2lnbmF0dXJl" };
beforeEach(() => {
  verify.mockReset().mockResolvedValue({ sub: "verified-user", email: "founder@example.test", emailVerified: true });
  fetchOwner.mockReset().mockResolvedValue(
    Response.json({ ok: true, replayed: false, operationId: "rec_fixture-op", invitations: [] }, { status: 201 })
  );
});
const call = (
  payload: unknown = body,
  headers: Record<string, string> = { authorization: "Bearer issuer.fixture.jwt" },
  path = "/api/v1/recovery/memberships",
  method = "POST"
) =>
  handleMembershipRecoveryEntry(
    new Request(`https://gateway.test${path}`, {
      method,
      headers,
      ...(method === "POST" ? { body: JSON.stringify(payload) } : {}),
    }),
    env
  );

it("forwards only the caller's own credential and the signed approval", async () => {
  const response = await call(body, {
    authorization: "Bearer issuer.fixture.jwt",
    "x-user-id": "forged",
    "x-tenant-id": "forged",
  });
  expect(response.status).toBe(201);
  const forwarded = fetchOwner.mock.calls[0][0] as Request;
  expect(new URL(forwarded.url).pathname).toBe("/v1/recovery/memberships");
  expect(forwarded.headers.get("authorization")).toBe("Bearer issuer.fixture.jwt");
  expect(forwarded.headers.get("x-user-id")).toBeNull();
  expect(forwarded.headers.get("x-iw-gateway-assertion")).toBeNull();
  expect(await forwarded.json()).toEqual(body);
});

it.each([
  [null, 401],
  [{ sub: "verified-user", email: "founder@example.test", emailVerified: false }, 403],
])("requires a verified issuer credential (%j)", async (claims, status) => {
  verify.mockResolvedValue(claims);
  expect((await call()).status).toBe(status);
  expect(fetchOwner).not.toHaveBeenCalled();
});

it("refuses a missing credential, extra fields, other paths and methods", async () => {
  expect((await call(body, {})).status).toBe(401);
  expect((await call({ ...body, tenantId: "x" })).status).toBe(400);
  expect((await call({ approval: "has spaces", signature: "x" })).status).toBe(400);
  expect((await call(body, undefined, "/api/v1/recovery/memberships?x=1")).status).toBe(404);
  expect((await call(body, undefined, "/api/v1/recovery/memberships", "GET")).status).toBe(405);
  expect(fetchOwner).not.toHaveBeenCalled();
});

it("passes the owner's refusal code through and hides unexpected answers", async () => {
  fetchOwner.mockResolvedValueOnce(Response.json({ error: "recovery_approval_rejected" }, { status: 403 }));
  const refused = await call();
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: "recovery_approval_rejected" });
  fetchOwner.mockResolvedValueOnce(Response.json({ error: "Internal: stack" }, { status: 500 }));
  const failed = await call();
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({ error: "recovery_unavailable" });
  fetchOwner.mockResolvedValueOnce(Response.json({ ok: true }));
  expect((await call()).status).toBe(502);
});
