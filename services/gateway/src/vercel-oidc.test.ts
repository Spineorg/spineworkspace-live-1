import { afterEach, describe, expect, it } from "vitest";
import { clearVercelJwksCache, vercelOidcPolicy, verifyVercelServiceToken } from "./vercel-oidc";

const ISSUER = "https://oidc.vercel.com/example-team";
const AUDIENCE = "https://gateway.example.test/internal/connect";
const SUBJECT = "owner:example-team:project:example-project:environment:production";
const CONFIG = {
  VERCEL_OIDC_ISSUER: ISSUER,
  CONNECT_SERVICE_AUDIENCE: AUDIENCE,
  CONNECT_SERVICE_SUBJECTS: SUBJECT,
  VERCEL_CONNECT_PROJECT_ID: "prj_exampleProject01",
  VERCEL_CONNECT_OWNER_ID: "team_exampleTeam0001",
};
const policy = vercelOidcPolicy(CONFIG)!;

const encoder = new TextEncoder();
const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(typeof bytes === "string" ? encoder.encode(bytes) : bytes).toString("base64url");

async function keyPair() {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  return { pair, jwk };
}

async function sign(privateKey: CryptoKey, header: Record<string, unknown>, claims: Record<string, unknown>) {
  const head = b64url(JSON.stringify(header));
  const body = b64url(JSON.stringify(claims));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, encoder.encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

function claims(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: ISSUER, aud: AUDIENCE, sub: SUBJECT, iat: now - 5, nbf: now - 5, exp: now + 3600,
    project_id: CONFIG.VERCEL_CONNECT_PROJECT_ID, owner_id: CONFIG.VERCEL_CONNECT_OWNER_ID,
    environment: "production", ...overrides,
  };
}

async function setup() {
  const { pair, jwk } = await keyPair();
  let keys: unknown[] = [{ ...jwk, kid: "key-1", use: "sig", alg: "RS256" }];
  let calls = 0;
  let available = true;
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls += 1;
    expect(String(input)).toBe(`${ISSUER}/.well-known/jwks`);
    if (!available) return new Response("down", { status: 503 });
    return Response.json({ keys });
  }) as typeof fetch;
  const token = (overrides: Record<string, unknown> = {}, header: Record<string, unknown> = { alg: "RS256", kid: "key-1" }) =>
    sign(pair.privateKey, header, claims(overrides));
  return {
    token, fetchImpl, pair, jwk,
    calls: () => calls,
    setKeys: (next: unknown[]) => { keys = next; },
    setAvailable: (value: boolean) => { available = value; },
  };
}

afterEach(() => clearVercelJwksCache());

describe("Vercel OIDC service identity", () => {
  it("accepts the configured project, environment and audience", async () => {
    const f = await setup();
    const result = await verifyVercelServiceToken(`Bearer ${await f.token()}`, policy, { fetch: f.fetchImpl });
    expect(result).toEqual({ ok: true, identity: { subject: SUBJECT, environment: "production" } });
  });

  it("fails closed when any part of the policy is missing or malformed", async () => {
    for (const key of Object.keys(CONFIG) as (keyof typeof CONFIG)[]) {
      expect(vercelOidcPolicy({ ...CONFIG, [key]: "" })).toBeNull();
    }
    expect(vercelOidcPolicy({ ...CONFIG, VERCEL_OIDC_ISSUER: "https://oidc.vercel.com" })).toBeNull();
    expect(vercelOidcPolicy({ ...CONFIG, CONNECT_SERVICE_AUDIENCE: "http://gateway.example.test" })).toBeNull();
    expect(vercelOidcPolicy({ ...CONFIG, CONNECT_SERVICE_SUBJECTS: "owner:example-team:project:example-project" })).toBeNull();
    const f = await setup();
    expect(await verifyVercelServiceToken(`Bearer ${await f.token()}`, null, { fetch: f.fetchImpl }))
      .toEqual({ ok: false, status: 503, code: "service_identity_unconfigured" });
  });

  it("rejects other issuers, audiences, subjects, projects and owners", async () => {
    const f = await setup();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ iss: "https://oidc.vercel.com/other-team" }, "service_identity_invalid"],
      [{ aud: "https://vercel.com/example-team" }, "service_identity_invalid"],
      [{ sub: "owner:example-team:project:other-project:environment:production" }, "service_identity_forbidden"],
      [{ environment: "preview" }, "service_identity_forbidden"],
      [{ project_id: "prj_otherProject0001" }, "service_identity_forbidden"],
      [{ owner_id: "team_otherTeam000001" }, "service_identity_forbidden"],
    ];
    for (const [overrides, code] of cases) {
      const result = await verifyVercelServiceToken(`Bearer ${await f.token(overrides)}`, policy, { fetch: f.fetchImpl });
      expect(result, JSON.stringify(overrides)).toEqual({ ok: false, status: 401, code });
    }
  });

  it("refuses algorithm confusion, missing key ids and unsigned tokens", async () => {
    const f = await setup();
    for (const header of [{ alg: "HS256", kid: "key-1" }, { alg: "none", kid: "key-1" }, { alg: "RS256" }, { alg: "EdDSA", kid: "key-1" }]) {
      const result = await verifyVercelServiceToken(`Bearer ${await f.token({}, header)}`, policy, { fetch: f.fetchImpl });
      expect(result, JSON.stringify(header)).toMatchObject({ ok: false, status: 401 });
    }
    for (const value of [null, "", "Bearer", `Basic ${await f.token()}`, `Bearer ${await f.token()} extra`]) {
      expect(await verifyVercelServiceToken(value, policy, { fetch: f.fetchImpl }))
        .toEqual({ ok: false, status: 401, code: "service_identity_required" });
    }
  });

  it("rejects a tampered signature and a token signed by another key", async () => {
    const f = await setup();
    const token = await f.token();
    const [head, body] = token.split(".");
    const forgedBody = b64url(JSON.stringify(claims({ sub: SUBJECT, project_id: CONFIG.VERCEL_CONNECT_PROJECT_ID, extra: true })));
    const tampered = `${head}.${forgedBody}.${token.split(".")[2]}`;
    expect(await verifyVercelServiceToken(`Bearer ${tampered}`, policy, { fetch: f.fetchImpl }))
      .toMatchObject({ ok: false, status: 401 });
    const other = await keyPair();
    const foreign = await sign(other.pair.privateKey, { alg: "RS256", kid: "key-1" }, claims());
    expect(await verifyVercelServiceToken(`Bearer ${foreign}`, policy, { fetch: f.fetchImpl }))
      .toMatchObject({ ok: false, status: 401 });
    expect(body).toBeTruthy();
  });

  it("rejects expired, future-issued and over-long tokens", async () => {
    const f = await setup();
    const now = Math.floor(Date.now() / 1000);
    for (const overrides of [
      { iat: now - 7200, nbf: now - 7200, exp: now - 10 },
      { iat: now + 600, nbf: now - 5 },
      { iat: now - 5, exp: now + 3 * 3600 },
      { exp: undefined },
    ]) {
      expect(await verifyVercelServiceToken(`Bearer ${await f.token(overrides)}`, policy, { fetch: f.fetchImpl }), JSON.stringify(overrides))
        .toMatchObject({ ok: false, status: 401 });
    }
  });

  it("caches keys, refetches once for a rotated key and fails closed when keys are unavailable", async () => {
    const f = await setup();
    await verifyVercelServiceToken(`Bearer ${await f.token()}`, policy, { fetch: f.fetchImpl });
    await verifyVercelServiceToken(`Bearer ${await f.token()}`, policy, { fetch: f.fetchImpl });
    expect(f.calls()).toBe(1);
    // Rotation inside the refresh floor does not trigger a fetch storm.
    expect(await verifyVercelServiceToken(`Bearer ${await f.token({}, { alg: "RS256", kid: "key-2" })}`, policy, { fetch: f.fetchImpl }))
      .toMatchObject({ ok: false, status: 401 });
    expect(f.calls()).toBe(1);
    const later = Date.now() + 2 * 60 * 1000;
    f.setKeys([{ ...f.jwk, kid: "key-2", use: "sig" }]);
    expect(await verifyVercelServiceToken(`Bearer ${await f.token({}, { alg: "RS256", kid: "key-2" })}`, policy, { fetch: f.fetchImpl, now: () => later }))
      .toMatchObject({ ok: true });
    expect(f.calls()).toBe(2);
    clearVercelJwksCache();
    f.setAvailable(false);
    expect(await verifyVercelServiceToken(`Bearer ${await f.token()}`, policy, { fetch: f.fetchImpl }))
      .toEqual({ ok: false, status: 503, code: "service_identity_keys_unavailable" });
  });

  it("refuses keys that are not RSA signing keys", async () => {
    const f = await setup();
    f.setKeys([{ ...f.jwk, kid: "key-1", use: "enc" }]);
    expect(await verifyVercelServiceToken(`Bearer ${await f.token()}`, policy, { fetch: f.fetchImpl }))
      .toEqual({ ok: false, status: 401, code: "service_identity_invalid" });
  });
});
