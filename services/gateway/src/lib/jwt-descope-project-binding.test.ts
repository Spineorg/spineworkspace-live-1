import { afterEach, describe, expect, it, vi } from "vitest";
import { descopeIssuerProjectId, verifyJWT } from "./jwt";

/**
 * Descope-issued RS256 tokens must verify ONLY against the deployment's
 * configured DESCOPE_PROJECT_ID. Before this fix the JWKS project came from the
 * token's own `iss`, so a token minted by any Descope project verified.
 */
const TRUSTED = "P3KImTrustedProject000000000";

const b64url = (b: ArrayBuffer | Uint8Array | string) =>
  Buffer.from(typeof b === "string" ? b : b instanceof Uint8Array ? b : new Uint8Array(b))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

async function keypair(kid: string) {
  const kp = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;
  const jwk: JsonWebKey = { ...((await crypto.subtle.exportKey("jwk", kp.publicKey)) as JsonWebKey), kid, alg: "RS256", use: "sig" } as JsonWebKey;
  return { kp, jwk };
}

async function sign(privateKey: CryptoKey, kid: string, payload: Record<string, unknown>) {
  const h = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const p = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}

afterEach(() => vi.unstubAllGlobals());

const claims = (project: string) => ({
  iss: `https://api.descope.com/v1/apps/${project}`,
  sub: "U-test",
  tenant_id: "tenant-x",
  exp: Math.floor(Date.now() / 1000) + 600,
});

describe("verifyJWT Descope project binding", () => {
  it("parses project ids from Descope issuers", () => {
    expect(descopeIssuerProjectId(`https://api.descope.com/v1/apps/${TRUSTED}`)).toBe(TRUSTED);
    expect(descopeIssuerProjectId(`https://api.descope.com/v1/apps/agentic/${TRUSTED}/MS123`)).toBe(TRUSTED);
    expect(descopeIssuerProjectId(`https://evil.example/descope/v1/apps/${TRUSTED}`)).toBe("");
  });

  it("rejects Descope sessions without fetching Descope JWKS", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    const project = "P3KImAudProject000000000000";
    const { kp } = await keypair("k-aud");
    const token = await sign(kp.privateKey, "k-aud", { ...claims(project), aud: project });
    const r = await verifyJWT(token, undefined, undefined, undefined, undefined, { descopeProjectId: project });
    expect(r).toMatchObject({ valid: false, error: "Descope sessions are not accepted" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
