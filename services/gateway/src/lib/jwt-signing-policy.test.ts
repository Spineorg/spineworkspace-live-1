import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { signJWT, verifyJWT } from "./jwt";
import { mintServiceToken } from "./service-call";

/**
 * Signing policy: a configured private key that cannot sign is never replaced silently.
 * RS256-only classes fail; HS256-compatible classes log the failure and keep working.
 */

const ISSUER = "https://auth.spineworkspace.com";
const AUDIENCE = "https://mcp.spineworkspace.com";
const SECRET = "test-only-hs256-secret-value";

const now = () => Math.floor(Date.now() / 1000);
const claims = () => ({
  iss: ISSUER,
  aud: AUDIENCE,
  sub: "user-1",
  tenant_id: "tenant-1",
  role: "member",
  scope: "full",
  exp: now() + 600,
});
const headerOf = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));

let privateJwkJson: string;
let publicJwk: JsonWebKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  privateJwkJson = JSON.stringify({ ...privateJwk, kid: "test-key-1" });
  publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
});

afterEach(() => {
  vi.restoreAllMocks();
});

const quietConsole = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("RS256-only token classes", () => {
  it("sign RS256 with the configured key and verify against its public key", async () => {
    quietConsole();
    const token = await signJWT(claims(), privateJwkJson, SECRET, { requireRs256: true });
    expect(headerOf(token)).toMatchObject({ alg: "RS256", kid: "test-key-1" });
    expect((await verifyJWT(token, ISSUER, AUDIENCE, publicJwk)).valid).toBe(true);
  });

  it("fail instead of using HS256 when the configured key cannot sign", async () => {
    await expect(
      signJWT(claims(), "{not json", SECRET, { requireRs256: true, tokenClass: "service" })
    ).rejects.toMatchObject({ name: "JwtSigningError", code: "signing_key_unusable" });
  });

  it("fail when no key is configured, even with an HS256 secret", async () => {
    await expect(signJWT(claims(), undefined, SECRET, { requireRs256: true })).rejects.toMatchObject(
      { code: "signing_key_missing" }
    );
  });

  it("treat a secret-store key that cannot be read as unusable", async () => {
    const store = { get: async () => Promise.reject(new Error("unavailable")) };
    await expect(signJWT(claims(), store, SECRET, { requireRs256: true })).rejects.toMatchObject({
      code: "signing_key_unusable",
    });
  });

  it("include service tokens", async () => {
    quietConsole();
    await expect(mintServiceToken("", "tenant-1")).rejects.toMatchObject({
      code: "signing_key_missing",
    });
    await expect(mintServiceToken("{not json", "tenant-1")).rejects.toMatchObject({
      code: "signing_key_unusable",
    });
    expect(headerOf(await mintServiceToken(privateJwkJson, "tenant-1")).alg).toBe("RS256");
  });
});

describe("HS256-compatible token classes", () => {
  it("keep RS256 when the configured key can sign", async () => {
    quietConsole();
    const token = await signJWT(claims(), privateJwkJson, SECRET, { tokenClass: "session" });
    expect(headerOf(token).alg).toBe("RS256");
  });

  it("keep HS256 when no private key is configured", async () => {
    const error = quietConsole();
    const token = await signJWT(claims(), undefined, SECRET, { tokenClass: "session" });
    expect(headerOf(token).alg).toBe("HS256");
    expect((await verifyJWT(token, ISSUER, AUDIENCE, undefined, SECRET)).valid).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });

  it("log an unusable configured key, without key material, before using HS256", async () => {
    const error = quietConsole();
    // A public key pasted where the private key belongs parses but cannot sign.
    const publicOnly = JSON.stringify({ ...publicJwk, kid: "test-key-1" });
    const token = await signJWT(claims(), publicOnly, SECRET, { tokenClass: "session" });
    expect(headerOf(token).alg).toBe("HS256");
    expect(error.mock.calls).toEqual([
      [JSON.stringify({ event: "jwt_signing_key_unusable", tokenClass: "session", fallback: "HS256" })],
    ]);
  });

  it("still fail when there is neither a usable key nor an HS256 secret", async () => {
    await expect(signJWT(claims(), undefined, undefined)).rejects.toMatchObject({
      code: "hs256_secret_missing",
    });
  });
});

describe("published key check", () => {
  it("logs once per isolate when the signing key is not the published key", async () => {
    vi.resetModules();
    const fresh = await import("./jwt");
    const error = quietConsole();
    await fresh.signJWT(claims(), privateJwkJson, undefined, { requireRs256: true });
    await fresh.signJWT(claims(), privateJwkJson, undefined, { requireRs256: true });
    expect(error.mock.calls).toEqual([
      [JSON.stringify({ event: "jwt_signing_key_not_published", kid: "test-key-1" })],
    ]);
  });
});
