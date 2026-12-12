import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { clearNeonAuthJwksCache, verifyNeonAuthJwt } from "./neon-auth";

/**
 * AUTH-01 acceptance matrix for the verifier that guards product login.
 *
 * Each case is a rejection the card requires: unconfigured issuer, subdomain or
 * path variant, missing or wrong audience, bad signature, unsupported
 * algorithm, malformed or missing lifetime, and cross-environment tokens. The
 * key-selection cases assert that the JWKS document is fetched from the
 * configured issuer and never for an untrusted one.
 */

const BASE = "https://auth.example.test/neondb/auth";
const ORIGIN = "https://auth.example.test";
const NOW = 1_000_000;
const KID = "fixture-key";

let signingKeys: CryptoKeyPair;
let publicJwk: JsonWebKey;
let foreignKeys: CryptoKeyPair;

beforeAll(async () => {
  signingKeys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  publicJwk = (await crypto.subtle.exportKey("jwk", signingKeys.publicKey)) as JsonWebKey;
  foreignKeys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
});

afterEach(clearNeonAuthJwksCache);

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function mint({
  header = { alg: "EdDSA", kid: KID },
  payload = {},
  signWith = signingKeys.privateKey,
}: {
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
  signWith?: CryptoKey;
} = {}): Promise<string> {
  const encodedHeader = encode(header);
  const encodedPayload = encode({
    sub: "person-1",
    iss: BASE,
    aud: BASE,
    exp: NOW + 600,
    ...payload,
  });
  const signature = await crypto.subtle.sign(
    "Ed25519",
    signWith,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)
  );
  return `${encodedHeader}.${encodedPayload}.${Buffer.from(signature).toString("base64url")}`;
}

/** A published JWK carries a `kid`; the DOM `JsonWebKey` type does not model it. */
type PublishedJwk = JsonWebKey & { kid?: string };

/** Records every JWKS URL requested so key selection can be asserted. */
function jwks(keys: PublishedJwk[] = [{ ...publicJwk, kid: KID }]) {
  const requested: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    requested.push(String(input));
    return Response.json({ keys });
  }) as unknown as typeof fetch;
  return { fetchImpl, requested };
}

async function verify(token: string, base = BASE, fetchImpl?: typeof fetch) {
  const stub = jwks();
  return verifyNeonAuthJwt(token, base, {
    now: NOW,
    fetchImpl: fetchImpl ?? stub.fetchImpl,
  });
}

describe("Neon Auth acceptance: a valid session is accepted", () => {
  it("accepts a correctly signed token with the configured issuer and audience", async () => {
    const claims = await verify(await mint());
    expect(claims).toMatchObject({ sub: "person-1", iss: BASE });
  });

  it("accepts the issuer origin as an audience", async () => {
    expect(await verify(await mint({ payload: { aud: ORIGIN } }))).not.toBeNull();
  });
});

describe("Neon Auth acceptance: issuer", () => {
  it.each([
    ["a different origin", "https://evil.example.test/neondb/auth"],
    ["a subdomain of the configured host", "https://evil.auth.example.test/neondb/auth"],
    ["a look-alike host", "https://auth.example.test.evil.example/neondb/auth"],
    ["a different path on the same origin", `${ORIGIN}/other`],
    ["plain http", "http://auth.example.test/neondb/auth"],
  ])("rejects %s", async (_label, iss) => {
    expect(await verify(await mint({ payload: { iss } }))).toBeNull();
  });

  it("rejects a token with no issuer", async () => {
    expect(await verify(await mint({ payload: { iss: undefined } }))).toBeNull();
  });

  it("does not fetch keys for an untrusted issuer", async () => {
    const stub = jwks();
    const token = await mint({ payload: { iss: "https://evil.example.test/neondb/auth" } });
    expect(await verifyNeonAuthJwt(token, BASE, { now: NOW, fetchImpl: stub.fetchImpl })).toBeNull();
    expect(stub.requested).toEqual([]);
  });
});

describe("Neon Auth acceptance: audience", () => {
  it("rejects a token with no audience", async () => {
    expect(await verify(await mint({ payload: { aud: undefined } }))).toBeNull();
  });

  it("rejects an empty audience list", async () => {
    expect(await verify(await mint({ payload: { aud: [] } }))).toBeNull();
  });

  it.each([
    ["a foreign audience", "https://other.example.test"],
    ["a look-alike audience", "https://auth.example.test.evil.example"],
    ["a non-string audience", 42],
  ])("rejects %s", async (_label, aud) => {
    expect(await verify(await mint({ payload: { aud } }))).toBeNull();
  });
});

describe("Neon Auth acceptance: lifetime", () => {
  it("rejects a token with no expiry", async () => {
    expect(await verify(await mint({ payload: { exp: undefined } }))).toBeNull();
  });

  it("rejects a non-numeric expiry", async () => {
    expect(await verify(await mint({ payload: { exp: "9999999999" } }))).toBeNull();
  });

  it("rejects an expired token", async () => {
    expect(await verify(await mint({ payload: { exp: NOW - 1 } }))).toBeNull();
  });

  it("rejects a token that is not active yet", async () => {
    expect(await verify(await mint({ payload: { nbf: NOW + 100 } }))).toBeNull();
  });
});

describe("Neon Auth acceptance: subject", () => {
  it("rejects a token with no subject", async () => {
    expect(await verify(await mint({ payload: { sub: "" } }))).toBeNull();
  });
});

describe("Neon Auth acceptance: algorithm", () => {
  it.each([["none"], ["HS256"], ["RS512"], ["ES256"]])("rejects alg %s", async (alg) => {
    expect(await verify(await mint({ header: { alg, kid: KID } }))).toBeNull();
  });

  it("rejects a token with no alg header", async () => {
    expect(await verify(await mint({ header: { kid: KID } }))).toBeNull();
  });
});

describe("Neon Auth acceptance: signature and key selection", () => {
  it("rejects a token signed by a key that is not in the JWKS", async () => {
    expect(await verify(await mint({ signWith: foreignKeys.privateKey }))).toBeNull();
  });

  it("rejects a token whose kid is absent from the JWKS", async () => {
    expect(await verify(await mint({ header: { alg: "EdDSA", kid: "unknown-key" } }))).toBeNull();
  });

  it("rejects a tampered payload", async () => {
    const token = await mint();
    const [header, , signature] = token.split(".");
    const tampered = encode({ sub: "person-1", iss: BASE, aud: BASE, exp: NOW + 600, role: "owner" });
    expect(await verify(`${header}.${tampered}.${signature}`)).toBeNull();
  });

  it("fetches the JWKS from the configured issuer, not from the token", async () => {
    const stub = jwks();
    await verifyNeonAuthJwt(await mint(), BASE, { now: NOW, fetchImpl: stub.fetchImpl });
    expect(stub.requested).toEqual([`${BASE}/.well-known/jwks.json`]);
  });
});

describe("Neon Auth acceptance: cross-environment rejection", () => {
  const PROD_BASE = "https://auth.spineworkspace.com/neondb/auth";
  const TEST_BASE = "https://auth.test.spineworkspace.com/neondb/auth";

  it("rejects a test-lane token presented to the production verifier", async () => {
    const testToken = await mint({ payload: { iss: TEST_BASE, aud: TEST_BASE } });
    const stub = jwks();
    expect(
      await verifyNeonAuthJwt(testToken, PROD_BASE, { now: NOW, fetchImpl: stub.fetchImpl })
    ).toBeNull();
    expect(stub.requested).toEqual([]);
  });

  it("rejects a production token presented to the test-lane verifier", async () => {
    const prodToken = await mint({ payload: { iss: PROD_BASE, aud: PROD_BASE } });
    expect(await verifyNeonAuthJwt(prodToken, TEST_BASE, { now: NOW, fetchImpl: jwks().fetchImpl })).toBeNull();
  });
});

describe("Neon Auth acceptance: configured base URL hardening", () => {
  it.each([
    ["plain http", "http://auth.example.test/neondb/auth"],
    ["embedded credentials", "https://user:pw@auth.example.test/neondb/auth"],
    ["a query string", `${BASE}?x=1`],
    ["a fragment", `${BASE}#x`],
    ["an empty value", ""],
    ["a non-URL", "not a url"],
  ])("rejects a base URL with %s", async (_label, base) => {
    expect(await verifyNeonAuthJwt(await mint(), base, { now: NOW, fetchImpl: jwks().fetchImpl })).toBeNull();
  });
});
