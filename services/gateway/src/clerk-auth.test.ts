import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CLERK_API_URL,
  DEFAULT_CLERK_AUTHORIZED_PARTIES,
  DEFAULT_CLERK_ISSUER,
  DEFAULT_CLERK_JWKS_URL,
  DEFAULT_CLERK_JWT_PUBLIC_KEY,
  DEFAULT_CLERK_PUBLISHABLE_KEY,
  resolveClerkAuthorizedParties,
  verifyClerkJwtSignature,
  verifyClerkToken,
} from "./clerk-auth";
import { resolveIdentityPrincipal } from "./identity-principal";

function makeJwt(payload: Record<string, unknown>): string {
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode(payload)}.sig`;
}

describe("Unified Clerk One Auth adapter & principal resolution", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("includes cs, platform, app, auth, and gateway origins in default Clerk authorized parties", () => {
    expect(DEFAULT_CLERK_AUTHORIZED_PARTIES).toContain("https://cs.spineworkspace.com");
    expect(DEFAULT_CLERK_AUTHORIZED_PARTIES).toContain("https://platform.spineworkspace.com");
    expect(DEFAULT_CLERK_AUTHORIZED_PARTIES).toContain("https://app.spineworkspace.com");
    expect(DEFAULT_CLERK_AUTHORIZED_PARTIES).toContain("https://gateway.spineworkspace.com");

    const extended = resolveClerkAuthorizedParties("https://custom.spineworkspace.com/");
    expect(extended).toContain("https://custom.spineworkspace.com");
    expect(extended).toContain("https://cs.spineworkspace.com");
  });

  it("rejects Clerk tokens whose azp origin is not an authorized SpineWorkspace party", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const token = makeJwt({ sid: "sess_1", azp: "https://evil.example.com" });
    const res = await verifyClerkToken(token, "sk_test_123");
    expect(res).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("verifies Clerk tokens for authorized parties and maps VerifiedPrincipal via resolveIdentityPrincipal", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("/v1/sessions/sess_ok/verify")) {
        return Response.json({ status: "active", user_id: "user_clerk_1" });
      }
      if (url.endsWith("/v1/users/user_clerk_1")) {
        return Response.json({
          first_name: "Nirmal",
          last_name: "Prince",
          email_addresses: [{ email_address: "nirmal@spineworkspace.com" }],
          public_metadata: {},
        });
      }
      if (url.includes("/organization_memberships")) {
        return Response.json({
          data: [{ organization: { id: "org_spine_1" }, role: "org:admin" }],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const token = makeJwt({ sid: "sess_ok", azp: "https://cs.spineworkspace.com" });
    const principal = await resolveIdentityPrincipal(token, {
      CLERK_SECRET_KEY: "sk_live_test",
    });

    expect(principal).toMatchObject({
      userId: "user_clerk_1",
      email: "nirmal@spineworkspace.com",
      tenantId: "org_spine_1",
      roles: ["org:admin"],
      surface: "spineworkspace-web",
    });
  });

  it("exposes production clerk.spineworkspace.com constants and verifies RS256 JWTs locally", async () => {
    expect(DEFAULT_CLERK_ISSUER).toBe("https://clerk.spineworkspace.com");
    expect(DEFAULT_CLERK_API_URL).toBe("https://api.clerk.com");
    expect(DEFAULT_CLERK_JWKS_URL).toBe("https://clerk.spineworkspace.com/.well-known/jwks.json");
    expect(DEFAULT_CLERK_PUBLISHABLE_KEY).toBe("pk_live_Y2xlcmsuc3BpbmV3b3Jrc3BhY2UuY29tJA");
    expect(DEFAULT_CLERK_JWT_PUBLIC_KEY).toContain("-----BEGIN PUBLIC KEY-----");
    expect(DEFAULT_CLERK_AUTHORIZED_PARTIES).toContain("https://clerk.spineworkspace.com");

    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const spkiPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({
        iss: DEFAULT_CLERK_ISSUER,
        sub: "user_rs256_1",
        sid: "sess_rs256_1",
        azp: "https://platform.spineworkspace.com",
        org_id: "org_live_1",
        org_role: "org:owner",
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString("base64url");
    const sig = cryptoSign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
    const signedJwt = `${header}.${payload}.${sig}`;

    const verified = await verifyClerkJwtSignature(signedJwt, spkiPem);
    expect(verified?.sub).toBe("user_rs256_1");

    const principal = await resolveIdentityPrincipal(signedJwt, {
      CLERK_JWT_KEY: spkiPem,
      CLERK_ISSUER: DEFAULT_CLERK_ISSUER,
    });
    expect(principal).toMatchObject({
      userId: "user_rs256_1",
      tenantId: "org_live_1",
      roles: ["org:owner"],
    });
  });
});
