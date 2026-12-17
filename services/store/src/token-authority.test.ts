import { describe, expect, it } from "vitest";
import {
  mintStoreAssertion,
  verifyBearerToken,
  verifyStoreAssertion,
  type StoreAuthEnv,
} from "./token-authority";

const SECRET = "oauth-test-secret";
const ISSUER = "https://auth.spineworkspace.com";
const AUDIENCE = "https://mcp.spineworkspace.com";

const hs256Env: StoreAuthEnv = {
  OAUTH_HS256_SECRET: SECRET,
  OAUTH_ISSUER: ISSUER,
  OAUTH_RESOURCE: AUDIENCE,
};

async function signHs256(payload: Record<string, unknown>): Promise<string> {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${body}`))
  );
  let binary = "";
  for (let i = 0; i < signature.length; i++) binary += String.fromCharCode(signature[i]);
  const sig = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `${header}.${body}.${sig}`;
}

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sub: "user-1",
    tenant_id: "tenant-a",
    iss: ISSUER,
    aud: AUDIENCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  };
}

describe("verifyBearerToken", () => {
  it("rejects an expired token", async () => {
    const token = await signHs256(claims({ exp: Math.floor(Date.now() / 1000) - 10 }));
    const result = await verifyBearerToken(token, hs256Env);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(401);
  });

  it("rejects a token from another issuer", async () => {
    const token = await signHs256(claims({ iss: "https://evil.example" }));
    const result = await verifyBearerToken(token, hs256Env);
    expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
  });

  it("rejects a token for another audience", async () => {
    const token = await signHs256(claims({ aud: "https://evil.example" }));
    const result = await verifyBearerToken(token, hs256Env);
    expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
  });

  it("rejects a Descope token whose issuer project is not configured", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(
      JSON.stringify(
        claims({
          iss: "https://api.descope.com/v1/apps/attacker-project",
          aud: "attacker-project",
        })
      )
    ).toString("base64url");
    const result = await verifyBearerToken(`${header}.${body}.sig`, {
      DESCOPE_PROJECT_ID: "Pconfigured",
    });
    expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
  });

  it("rejects a Descope token minted for another application audience", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(
      JSON.stringify(
        claims({
          iss: "https://api.descope.com/v1/apps/Pconfigured",
          aud: "another-app-resource",
        })
      )
    ).toString("base64url");
    const result = await verifyBearerToken(`${header}.${body}.sig`, {
      DESCOPE_PROJECT_ID: "Pconfigured",
    });
    expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
  });

  it("rejects a Descope token whose audience does not match DESCOPE_AUDIENCE", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const body = Buffer.from(
      JSON.stringify(
        claims({
          iss: "https://api.descope.com/v1/apps/Pconfigured",
          aud: "Pconfigured",
        })
      )
    ).toString("base64url");
    const result = await verifyBearerToken(`${header}.${body}.sig`, {
      DESCOPE_PROJECT_ID: "Pconfigured",
      DESCOPE_AUDIENCE: "store-audience",
    });
    expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
  });
});

describe("verifyStoreAssertion", () => {
  it("rejects an expired assertion", async () => {
    const assertion = await mintStoreAssertion("sekrit", "tenant-a", -30);
    const result = await verifyStoreAssertion(assertion, { SERVICE_SECRET: "sekrit" });
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("rejects reuse of a tenant-a assertion against tenant-b", async () => {
    const assertion = await mintStoreAssertion("sekrit", "tenant-a");
    const result = await verifyStoreAssertion(assertion, { SERVICE_SECRET: "sekrit" }, "tenant-b");
    expect(result).toMatchObject({ ok: false, status: 403, code: "TENANT_MISMATCH" });
  });
});
