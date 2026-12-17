import { afterEach, describe, expect, it, vi } from "vitest";
import { signJWT, type JWTPayload } from "../../gateway/src/lib/jwt";
import { verifyAuth } from "./handlers/tools";
import { mcpAccessTokenClaimsAllowed } from "./lib/oauth-constants";
import type { StructuredLog } from "./lib/logging";

const SECRET = "claim-binding-test-secret";
const ISSUER = "https://auth.spineworkspace.com";
const RESOURCE = "https://mcp.spineworkspace.com";
const log: StructuredLog = { info() {}, warn() {}, error() {}, debug() {} };

afterEach(() => vi.restoreAllMocks());

function claims(overrides: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    iss: ISSUER,
    aud: RESOURCE,
    sub: "user-1",
    tenant_id: "tenant-1",
    role: "Member",
    scope: "mcp:tools",
    exp: Math.floor(Date.now() / 1000) + 600,
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  }
  return base;
}

async function authenticate(payload: Record<string, unknown>, env: { OAUTH_ISSUER?: string; OAUTH_RESOURCE?: string } = {}) {
  // Deliberately sign malformed claims too, to exercise resource validation
  // independently of cryptographic authenticity.
  const token = await signJWT(payload as Omit<JWTPayload, "iat">, undefined, SECRET);
  return verifyAuth(`Bearer ${token}`, null, false, log, { OAUTH_HS256_SECRET: SECRET, ...env }, null, null);
}

describe("MCP access token issuer/audience binding", () => {
  it("accepts a first-party token for the origin and /mcp resource", async () => {
    expect(await authenticate(claims())).toMatchObject({ tenant_id: "tenant-1", user_id: "user-1" });
    expect(await authenticate(claims({ aud: `${RESOURCE}/mcp` }))).not.toBeNull();
    expect(await authenticate(claims({ aud: ["other", `${RESOURCE}/mcp`] }))).not.toBeNull();
  });

  it.each([
    ["missing issuer", { iss: undefined }],
    ["issuer that only contains the brand", { iss: "https://evil.example/spineworkspace" }],
    ["missing audience", { aud: undefined }],
    ["malformed audience array", { aud: [RESOURCE, 123] }],
    ["unrelated audience containing the brand", { aud: "https://app.spineworkspace.com" }],
    ["Descope-looking audience", { aud: "https://descope.example" }],
    ["missing expiry", { exp: undefined }],
    ["missing tenant", { tenant_id: undefined }],
    ["missing subject", { sub: undefined }],
  ])("rejects a validly signed token with %s", async (_label, overrides) => {
    expect(await authenticate(claims(overrides))).toBeNull();
  });

  it("binds exactly to configured issuer and resource", async () => {
    const env = { OAUTH_ISSUER: "https://auth.test.spineworkspace.com", OAUTH_RESOURCE: "https://mcp.test.spineworkspace.com" };
    expect(await authenticate(claims({ iss: env.OAUTH_ISSUER, aud: `${env.OAUTH_RESOURCE}/mcp` }), env)).not.toBeNull();
    expect(await authenticate(claims(), env)).toBeNull();
  });

  it("defaults to the production issuer and resource without accepting test-lane grants", async () => {
    expect(await authenticate(claims({ iss: "https://auth.test.spineworkspace.com", aud: "https://mcp.test.spineworkspace.com" }))).toBeNull();
    expect(await authenticate(claims({ iss: "https://auth.test.spineworkspace.com" }))).toBeNull();
    expect(await authenticate(claims({ aud: "https://mcp.test.spineworkspace.com" }))).toBeNull();
    expect(mcpAccessTokenClaimsAllowed(claims({ iss: "https://auth.spineworkspace.com.evil.io" }), {})).toBe(false);
  });

  it.each([
    ["zero", 0],
    ["expired", 1_800_000_000 - 1],
    ["exactly now", 1_800_000_000],
  ])("rejects a validly signed token whose expiry is %s", async (_label, exp) => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    expect(await authenticate(claims({ exp }))).toBeNull();
  });

  it("accepts a validly signed token before its future deadline", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    expect(await authenticate(claims({ exp: 1_800_000_001 }))).toMatchObject({ tenant_id: "tenant-1", user_id: "user-1" });
  });

  it("rejects a fractional deadline that passed within the current second", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_750);
    expect(await authenticate(claims({ exp: 1_800_000_000.5 }))).toBeNull();
  });
});
