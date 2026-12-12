import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { clearNeonAuthJwksCache, verifyNeonAuthJwt } from "./neon-auth";

describe("verified Neon tenant selection claims", () => {
  const base = "https://auth.example.test/neondb/auth";
  let keys: CryptoKeyPair;
  let publicKey: JsonWebKey;
  beforeAll(async () => {
    keys = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
    publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey) as JsonWebKey;
  });
  afterEach(clearNeonAuthJwksCache);
  async function verify(extra: Record<string, unknown>) {
    const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "fixture-key" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ sub: "fixture-person", iss: base, aud: base, exp: 2000, ...extra })).toString("base64url");
    const signed = `${header}.${payload}`;
    const signature = await crypto.subtle.sign("Ed25519", keys.privateKey, new TextEncoder().encode(signed));
    return verifyNeonAuthJwt(`${signed}.${Buffer.from(signature).toString("base64url")}`, base, { now: 1000,
      fetchImpl: async () => Response.json({ keys: [{ ...publicKey, kid: "fixture-key" }] }),
    });
  }
  it.each([{ tenants: ["tenant-a", "tenant-b"] }, { tenants: [{ id: "tenant-a" }, { id: "tenant-b" }] }, { tenants: { "tenant-a": {}, "tenant-b": {} } }])("does not silently select the first of multiple signed tenant memberships (%j)", async ({ tenants }) => {
    const claims = await verify({ tenants });
    expect(claims).toMatchObject({ sub: "fixture-person", membershipTenantIds: ["tenant-a", "tenant-b"] });
    expect(claims?.tenantId).toBeUndefined();
  });
  it("retains an explicit signed selection and a unique membership hint", async () => {
    expect(await verify({ tenants: ["tenant-a", "tenant-b"], dct: "tenant-b" })).toMatchObject({ tenantId: "tenant-b", membershipTenantIds: ["tenant-a", "tenant-b"] });
    expect(await verify({ tenants: ["tenant-a"] })).toMatchObject({ tenantId: "tenant-a", membershipTenantIds: ["tenant-a"] });
    expect(await verify({ tenant_id: "tenant-a" })).toMatchObject({ tenantId: "tenant-a", membershipTenantIds: ["tenant-a"] });
    expect(await verify({})).toMatchObject({ membershipTenantIds: [] });
  });
  it("rejects an expired signed credential independently of a saved tenant preference", async () => {
    expect(await verify({ exp: 999, dct: "tenant-a" })).toBeNull();
  });
  it.each([{}, { emailVerified: false }, { emailVerified: "true" }, { email_verified: "true" }, { emailVerified: true, email_verified: false }])("never infers email verification from an email or malformed claim (%j)", async extra => {
    expect(await verify({ email: "invitee@example.test", ...extra })).toMatchObject({ emailVerified: false });
  });
  it.each([{ emailVerified: true }, { email_verified: true }])("retains an explicit signed email verification claim (%j)", async extra => {
    expect(await verify({ email: "invitee@example.test", ...extra })).toMatchObject({ emailVerified: true });
  });
});
