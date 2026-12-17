import { beforeAll, describe, expect, it } from "vitest";
import { verifyJWT } from "./jwt";

/**
 * AUTH-01 acceptance matrix for the generic Gateway verifier, end to end.
 *
 * The helper-level cases live in `jwt-trusted-issuer.test.ts` and the algorithm
 * and lifetime cases in `jwt-verifier-hardening.test.ts`. This file proves the
 * remaining card requirements through `verifyJWT` itself: a bad signature, a
 * missing or wrong audience, an unconfigured issuer, and a token minted for
 * another environment.
 */

const ISSUER = "https://auth.spineworkspace.com";
const AUDIENCE = "https://mcp.spineworkspace.com";
const SECRET = "test-only-hs256-secret-value";
const OTHER_SECRET = "test-only-hs256-secret-value-other";

const now = () => Math.floor(Date.now() / 1000);

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

const claims = (overrides: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  aud: AUDIENCE,
  sub: "user-1",
  exp: now() + 600,
  ...overrides,
});

async function signHs256(payload: Record<string, unknown>, secret = SECRET) {
  const header = encode({ alg: "HS256", typ: "JWT" });
  const body = encode(payload);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${Buffer.from(signature).toString("base64url")}`;
}

let rsaKeys: CryptoKeyPair;
let rsaPublicJwk: JsonWebKey;
let foreignRsaKeys: CryptoKeyPair;
let foreignRsaPublicJwk: JsonWebKey;

beforeAll(async () => {
  const generate = () =>
    crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"]
    ) as Promise<CryptoKeyPair>;
  rsaKeys = await generate();
  foreignRsaKeys = await generate();
  rsaPublicJwk = (await crypto.subtle.exportKey("jwk", rsaKeys.publicKey)) as JsonWebKey;
  foreignRsaPublicJwk = (await crypto.subtle.exportKey("jwk", foreignRsaKeys.publicKey)) as JsonWebKey;
});

async function signRs256(payload: Record<string, unknown>, privateKey: CryptoKey) {
  const header = encode({ alg: "RS256", typ: "JWT", kid: "iw-oauth-key-1" });
  const body = encode(payload);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(`${header}.${body}`)
  );
  return `${header}.${body}.${Buffer.from(signature).toString("base64url")}`;
}

const verify = (token: string, issuer = ISSUER, audience = AUDIENCE) =>
  verifyJWT(token, issuer, audience, undefined, SECRET);

describe("Gateway acceptance: a valid token is accepted", () => {
  it("accepts a correctly signed HS256 token", async () => {
    expect(await verify(await signHs256(claims()))).toMatchObject({ valid: true });
  });

  it("accepts a correctly signed RS256 token against the configured key", async () => {
    const token = await signRs256(claims(), rsaKeys.privateKey);
    const result = await verifyJWT(token, ISSUER, AUDIENCE, rsaPublicJwk, SECRET);
    expect(result).toMatchObject({ valid: true });
  });
});

describe("Gateway acceptance: signature", () => {
  it("rejects an HS256 token signed with a different secret", async () => {
    const result = await verify(await signHs256(claims(), OTHER_SECRET));
    expect(result).toMatchObject({ valid: false, error: "Invalid HMAC signature" });
  });

  it("rejects an RS256 token signed by a key other than the configured one", async () => {
    const token = await signRs256(claims(), foreignRsaKeys.privateKey);
    const result = await verifyJWT(token, ISSUER, AUDIENCE, rsaPublicJwk, SECRET);
    expect(result).toMatchObject({ valid: false, error: "Invalid cryptographic signature" });
  });

  it("rejects a token whose payload was altered after signing", async () => {
    const token = await signHs256(claims());
    const [header, , signature] = token.split(".");
    const tampered = encode(claims({ role: "owner" }));
    expect(await verify(`${header}.${tampered}.${signature}`)).toMatchObject({ valid: false });
  });

  it("rejects a malformed token", async () => {
    expect(await verify("not-a-jwt")).toMatchObject({ valid: false, error: "Invalid token format" });
  });

  it("rejects HS256 when no verification secret is configured", async () => {
    const result = await verifyJWT(await signHs256(claims()), ISSUER, AUDIENCE, undefined, undefined);
    expect(result).toMatchObject({
      valid: false,
      error: "HS256 verification requires OAUTH_HS256_SECRET",
    });
  });
});

describe("Gateway acceptance: audience", () => {
  it("rejects a token with no audience", async () => {
    const result = await verify(await signHs256(claims({ aud: undefined })));
    expect(result).toMatchObject({ valid: false, error: "Invalid audience: missing" });
  });

  it("rejects a token with a wrong audience", async () => {
    const result = await verify(await signHs256(claims({ aud: "https://other.example.test" })));
    expect(result).toMatchObject({ valid: false, error: "Invalid audience: https://other.example.test" });
  });

  it("rejects a look-alike audience", async () => {
    const result = await verify(await signHs256(claims({ aud: "https://mcp.spineworkspace.com.evil.example" })));
    expect(result).toMatchObject({ valid: false });
  });
});

describe("Gateway acceptance: issuer", () => {
  it("rejects a token from an unconfigured issuer", async () => {
    const result = await verify(await signHs256(claims({ iss: "https://evil.example.test" })));
    expect(result).toMatchObject({ valid: false, error: "Invalid issuer: https://evil.example.test" });
  });

  it("rejects a token with no issuer", async () => {
    const result = await verify(await signHs256(claims({ iss: undefined })));
    expect(result).toMatchObject({ valid: false, error: "Invalid issuer: missing" });
  });

  it("rejects a Descope session before any key fetch", async () => {
    const result = await verify(await signHs256(claims({ iss: "https://api.descope.com/v1/apps/P123" })));
    expect(result).toMatchObject({ valid: false, error: "Descope sessions are not accepted" });
  });
});

describe("Gateway acceptance: cross-environment rejection", () => {
  const TEST_ISSUER = "https://auth.test.spineworkspace.com";
  const TEST_AUDIENCE = "https://mcp.test.spineworkspace.com";

  it("rejects a test-lane token presented to the production verifier", async () => {
    const token = await signHs256(claims({ iss: TEST_ISSUER, aud: TEST_AUDIENCE }));
    expect(await verify(token, ISSUER, AUDIENCE)).toMatchObject({ valid: false });
  });

  it("rejects a production token presented to the test-lane verifier", async () => {
    const token = await signHs256(claims());
    expect(await verify(token, TEST_ISSUER, TEST_AUDIENCE)).toMatchObject({ valid: false });
  });
});
