import { afterEach, describe, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache, neonAuthJwksUrl } from "@spineworkspace/types";
import { resolveIdentityPrincipal } from "./identity-principal";

const BASE = "https://auth.example.test/neondb/auth";
const PRODUCT_AUTH_URL = "https://ep-aged-tooth-awmhna1n.neonauth.c-12.us-east-1.aws.neon.tech/neondb/auth";

function b64url(value: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value instanceof Uint8Array ? value : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signedToken(claims: Record<string, unknown>) {
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const header = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "neon-test" }));
  const payload = b64url(JSON.stringify(claims));
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const signature = await crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, data);
  return {
    token: `${header}.${payload}.${b64url(signature)}`,
    jwk: { ...jwk, kid: "neon-test", alg: "EdDSA", use: "sig" },
  };
}

afterEach(() => {
  clearNeonAuthJwksCache();
  vi.unstubAllGlobals();
});

describe("Neon Auth product sessions", () => {
  it("builds the JWKS URL from the Neon Auth issuer", () => {
    expect(neonAuthJwksUrl(PRODUCT_AUTH_URL)).toBe(`${PRODUCT_AUTH_URL}/.well-known/jwks.json`);
  });

  it("fails closed and does not fetch JWKS when NEON_AUTH_URL is missing", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const principal = await resolveIdentityPrincipal("a.b.c", {});
    expect(principal).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("verifies a session JWT against a local Neon Auth JWKS", async () => {
    const now = Math.floor(Date.now() / 1000);
    const { token, jwk } = await signedToken({
      iss: BASE,
      aud: BASE,
      sub: "user-neon",
      email: "ada@example.test",
      name: "Ada",
      tenant_id: "tenant-neon",
      exp: now + 600,
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(url).toBe(`${BASE}/.well-known/jwks.json`);
      return Response.json({ keys: [jwk] });
    }));
    const principal = await resolveIdentityPrincipal(token, { NEON_AUTH_URL: BASE });
    expect(principal).toMatchObject({
      userId: "user-neon",
      email: "ada@example.test",
      tenantId: "tenant-neon",
    });
  });

  it("rejects a token signed by a key that is not in the Neon Auth JWKS", async () => {
    const now = Math.floor(Date.now() / 1000);
    const { token } = await signedToken({ iss: BASE, aud: BASE, sub: "user-neon", exp: now + 600 });
    const other = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const otherJwk = { ...(await crypto.subtle.exportKey("jwk", other.publicKey)), kid: "neon-test" };
    vi.stubGlobal("fetch", async () => Response.json({ keys: [otherJwk] }));
    expect(await resolveIdentityPrincipal(token, { NEON_AUTH_URL: BASE })).toBeNull();
  });
});
