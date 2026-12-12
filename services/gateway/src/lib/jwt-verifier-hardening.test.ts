import { describe, expect, it } from "vitest";
import { verifyJWT } from "./jwt";

/**
 * AUTH-01 acceptance: the generic Gateway verifier must reject tokens it cannot
 * actually validate — an unsupported `alg` (including "none") and a token with
 * no numeric lifetime. Both previously fell through to the RS256 path.
 */
const ISSUER = "https://auth.spineworkspace.com";
const AUDIENCE = "https://mcp.spineworkspace.com";
const SECRET = "test-only-hs256-secret-value";

const b64url = (value: string | ArrayBuffer | Uint8Array) =>
  Buffer.from(
    typeof value === "string" ? value : value instanceof Uint8Array ? value : new Uint8Array(value)
  )
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const now = () => Math.floor(Date.now() / 1000);

const claims = (overrides: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  aud: AUDIENCE,
  sub: "user-1",
  exp: now() + 600,
  ...overrides,
});

async function signHs256(payload: Record<string, unknown>, alg = "HS256") {
  const header = b64url(JSON.stringify({ alg, typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${b64url(signature)}`;
}

const verify = (token: string) => verifyJWT(token, ISSUER, AUDIENCE, undefined, SECRET);

describe("verifyJWT algorithm allowlist", () => {
  it("accepts a correctly signed HS256 token with a valid lifetime", async () => {
    const result = await verify(await signHs256(claims()));
    expect(result).toMatchObject({ valid: true });
    expect(result.payload?.sub).toBe("user-1");
  });

  it("rejects alg none even with a well-formed payload", async () => {
    const header = b64url(JSON.stringify({ alg: "none", typ: "JWT" }));
    const body = b64url(JSON.stringify(claims()));
    const result = await verify(`${header}.${body}.`);
    expect(result).toMatchObject({ valid: false, error: "Unsupported algorithm: none" });
  });

  it("rejects an unsupported HMAC variant", async () => {
    const result = await verify(await signHs256(claims(), "HS384"));
    expect(result).toMatchObject({ valid: false, error: "Unsupported algorithm: HS384" });
  });

  it("rejects an unsupported RSA variant", async () => {
    const result = await verify(await signHs256(claims(), "RS512"));
    expect(result).toMatchObject({ valid: false, error: "Unsupported algorithm: RS512" });
  });

  it("rejects a token with no alg header", async () => {
    const header = b64url(JSON.stringify({ typ: "JWT" }));
    const body = b64url(JSON.stringify(claims()));
    const result = await verify(`${header}.${body}.`);
    expect(result).toMatchObject({ valid: false, error: "Unsupported algorithm: missing" });
  });
});

describe("verifyJWT lifetime", () => {
  it("rejects a token with no expiry", async () => {
    const { exp: _exp, ...withoutExp } = claims();
    const result = await verify(await signHs256(withoutExp));
    expect(result).toMatchObject({ valid: false, error: "Token missing expiry" });
  });

  it("rejects a non-numeric expiry", async () => {
    const result = await verify(await signHs256(claims({ exp: "9999999999" })));
    expect(result).toMatchObject({ valid: false, error: "Token missing expiry" });
  });

  it("rejects an expired token", async () => {
    const result = await verify(await signHs256(claims({ exp: now() - 60 })));
    expect(result).toMatchObject({ valid: false, error: "Token expired" });
  });

  it("rejects a token that is not active yet", async () => {
    const result = await verify(await signHs256(claims({ nbf: now() + 600 })));
    expect(result).toMatchObject({ valid: false, error: "Token not active yet" });
  });
});
