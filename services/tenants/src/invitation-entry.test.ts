import { beforeEach, expect, it, vi } from "vitest";
import { handleInvitationEntry } from "./invitation-entry";
const deps = vi.hoisted(() => ({ verify: vi.fn(), accept: vi.fn(), preview: vi.fn() }));
vi.mock("@spineworkspace/types", async (original) => ({
  ...(await original<typeof import("@spineworkspace/types")>()),
  verifyNeonAuthJwt: deps.verify,
}));
vi.mock("./invitations", () => ({
  acceptInvitation: deps.accept,
  previewInvitation: deps.preview,
}));
const env = { DB: {} as D1Database, NEON_AUTH_URL: "https://auth.fixture.test/neon" };
beforeEach(() => {
  deps.verify
    .mockReset()
    .mockResolvedValue({
      sub: "verified-user",
      email: "invited@example.test",
      emailVerified: true,
    });
  deps.accept.mockReset().mockResolvedValue({ ok: true });
  deps.preview.mockReset().mockResolvedValue({ ok: true, invitation: { id: "mem" } });
});
const call = (
  headers: Record<string, string>,
  body: unknown = { token: "fixture-token", reviewHash: "a".repeat(64) },
  path = "accept"
) =>
  handleInvitationEntry(
    new Request(`https://tenants/v1/invitations/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
    env
  );
it("requires original issuer identity and forwards only that identity to acceptance", async () => {
  expect(
    (
      await call({
        authorization: "Bearer fixture.jwt",
        "x-user-email": "forged",
        "x-user-id": "forged",
      })
    ).status
  ).toBe(200);
  expect(deps.accept).toHaveBeenCalledWith(
    expect.objectContaining({ principalId: "verified-user", verifiedEmail: "invited@example.test" })
  );
});
it.each([
  {},
  { email: "invited@example.test" },
  { sub: "user", email: "invited@example.test", emailVerified: false },
])("rejects missing verified email claim %j", async (claims) => {
  deps.verify.mockResolvedValue(claims);
  expect([401, 403]).toContain((await call({ authorization: "Bearer fixture.jwt" })).status);
  expect(deps.accept).not.toHaveBeenCalled();
});
it("does not substitute a signed service assertion for issuer email verification", async () => {
  expect(
    (await call({ authorization: "Bearer fixture.jwt", "x-iw-gateway-assertion": "fixture" }))
      .status
  ).toBe(401);
  expect(deps.accept).not.toHaveBeenCalled();
});
it("rejects browser-authored role or tenant fields", async () => {
  expect(
    (await call({ authorization: "Bearer fixture.jwt" }, { token: "fixture", role: "owner" }))
      .status
  ).toBe(400);
  expect(deps.accept).not.toHaveBeenCalled();
});
it("keeps preview read-only and returns verified principal for exact review", async () => {
  const response = await call(
    { authorization: "Bearer fixture.jwt" },
    { token: "fixture" },
    "preview"
  );
  expect(await response.json()).toMatchObject({ principalId: "verified-user" });
  expect(deps.preview).toHaveBeenCalled();
  expect(deps.accept).not.toHaveBeenCalled();
});
