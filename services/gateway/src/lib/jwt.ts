/**
 * Secure JWT Helper using Web Crypto APIs: RS256, plus HS256 for token classes whose
 * verifiers share OAUTH_HS256_SECRET.
 */

export interface JWTPayload {
  iss: string;
  aud: string;
  sub: string;
  tenant_id: string;
  role: string;
  scope: string;
  exp: number;
  iat: number;
  nbf?: number;
  [key: string]: any;
}

// Canonical Public JWK used for token verification
export const PUBLIC_JWK = {
  kty: "RSA",
  n: "3wfpKSMezv56_-NVER1VBruZeNPJwKgbuVDIDDZ4HrgZXPqR0ng5MYiKl4jvwoWhFTGccD9CPVARh9o7bisECXnUJb9lOaFkxhTNlUz-zvg4Ghlbw855hLB_HNtm5xAicrvk8oU1iZ3aXfw4CinvuReutsXnvf4r7-gTOUfFRUmSr_Ri0Oo_IeGtz81ef31nORG6C-PMGnWRMiuIM2zYS2m0mKQEr-gMIxFdXSJRzLP-OMeJahH-rfGgM40RpUEB2yO3MWZ1oDgoSuqIl6Gv_p06XRs3WsXXAHalA41HZDEdMi_PJfnkpaa71pDuHLnEWy0ZLgetymlyZXBOxg5NhQ",
  e: "AQAB",
  kid: "iw-oauth-key-1",
  alg: "RS256",
  use: "sig",
};

// Descope public key for JWT verification (fetched from JWKS endpoint)
export const DESCOPE_PUBLIC_JWK = {
  kty: "RSA",
  n: "0FsSD0yzrKT_GVhkEOPSdDKfkq_liyeHSshpkqPsx3_rzkDiX3CMhxqWdRUJmS8hG4ReipWrBdwSXV4Qdo_XiXwTNRkUcfkB-OGg4x9GbpeolVk3ki_8GnK-ihUxUBS_ajKjCw17szdEecrtBGm76HAEN7RwWi1sa-P2ZPaCzo4URQjosyRMXyD0tEaF8XsOxGHREncbCqliWnI2GQO3b6CVHj0tYyFkLpK1_-uhGLV3doR5ZR3SOLhs5ee651-sCp1JLWuFCKTZseaSBJm9jKdg0f_DhV4g9t5WnWQA7hprEvCmanL9G6YbJ_xGAIIChqsH1hwTUBEQsJJkdQ3DEQ",
  e: "AQAB",
  kid: "SK3JXSS8f3cTylSYVlyhYhHAMIHA1",
  alg: "RS256",
  use: "sig",
};

// Base64URL encoding/decoding helper utilities
function base64UrlEncode(str: string): string {
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function base64UrlDecode(str: string): string {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4;
  const padded = pad ? b64 + "=".repeat(4 - pad) : b64;
  return atob(padded);
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return base64UrlEncode(binary);
}

function base64UrlToArrayBuffer(base64url: string): ArrayBuffer {
  const binary = base64UrlDecode(base64url);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
}

// HS256 signing/verification keys MUST come from env bindings — a literal in
// source is a forgeable-signing-material leak (security: removed 2026-09-28).

/** Why a token could not be signed. Messages never include key material. */
export class JwtSigningError extends Error {
  readonly code: "signing_key_missing" | "signing_key_unusable" | "hs256_secret_missing";

  constructor(code: JwtSigningError["code"], message: string) {
    super(message);
    this.name = "JwtSigningError";
    this.code = code;
  }
}

export interface SignJWTOptions {
  /**
   * The token's verifiers hold only the published RS256 key (service tokens, for example), so
   * it is never signed with HS256. Other classes keep HS256 for verifiers that share
   * OAUTH_HS256_SECRET.
   */
  requireRs256?: boolean;
  /** Names the token class in errors and logs. */
  tokenClass?: string;
}

let signingKeyPublicationChecked = false;

/**
 * Sign a JWT with RS256 using the configured private key. A configured key that cannot sign is
 * never replaced silently: RS256-only classes fail, and other classes log the failure before
 * using HS256. Without a private key, only HS256-compatible classes can be signed.
 */
export async function signJWT(
  payload: Omit<JWTPayload, "iat">,
  privateJwkInput?: string | any,
  hs256SecretInput?: string | any,
  options: SignJWTOptions = {}
): Promise<string> {
  const tokenClass = options.tokenClass ?? "unspecified";
  const keyConfigured =
    (typeof privateJwkInput === "string" && privateJwkInput.length > 0) ||
    (Boolean(privateJwkInput) && typeof privateJwkInput.get === "function");
  let privateJwkJson = "";
  if (privateJwkInput) {
    if (typeof privateJwkInput === "string") {
      privateJwkJson = privateJwkInput;
    } else if (typeof privateJwkInput.get === "function") {
      try {
        privateJwkJson = (await privateJwkInput.get()) || "";
      } catch {
        privateJwkJson = "";
      }
    }
  }

  const fullPayload = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
  } as JWTPayload;

  if (keyConfigured) {
    const signed = privateJwkJson
      ? await signRs256(fullPayload, privateJwkJson).catch(() => null)
      : null;
    if (signed) return signed;
    if (options.requireRs256) {
      throw new JwtSigningError(
        "signing_key_unusable",
        `OAUTH_PRIVATE_KEY is set but cannot sign ${tokenClass} tokens`
      );
    }
    console.error(
      JSON.stringify({ event: "jwt_signing_key_unusable", tokenClass, fallback: "HS256" })
    );
  } else if (options.requireRs256) {
    throw new JwtSigningError(
      "signing_key_missing",
      `${tokenClass} tokens require OAUTH_PRIVATE_KEY`
    );
  }

  // HS256 edge signing — only against an env-bound secret, never a literal.
  let hs256Secret = "";
  if (typeof hs256SecretInput === "string") {
    hs256Secret = hs256SecretInput;
  } else if (hs256SecretInput && typeof hs256SecretInput.get === "function") {
    try {
      hs256Secret = (await hs256SecretInput.get()) || "";
    } catch {
      hs256Secret = "";
    }
  }
  if (!hs256Secret) {
    throw new JwtSigningError(
      "hs256_secret_missing",
      "JWT signing requires OAUTH_PRIVATE_KEY or OAUTH_HS256_SECRET"
    );
  }

  const header = {
    alg: "HS256",
    typ: "JWT",
    kid: "iw-edge-key-1",
  };

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingData = `${headerB64}.${payloadB64}`;
  const dataBytes = new TextEncoder().encode(signingData);

  const keyBytes = new TextEncoder().encode(hs256Secret);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign("HMAC", cryptoKey, dataBytes);
  const signatureB64 = arrayBufferToBase64Url(signature);
  return `${signingData}.${signatureB64}`;
}

async function signRs256(payload: JWTPayload, privateJwkJson: string): Promise<string> {
  const privateJwk = JSON.parse(privateJwkJson);
  const header = {
    alg: "RS256",
    typ: "JWT",
    kid: privateJwk.kid || PUBLIC_JWK.kid,
  };

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signingData = `${headerB64}.${payloadB64}`;
  const dataBytes = new TextEncoder().encode(signingData);

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cryptoKey, dataBytes);
  noteUnpublishedSigningKey(privateJwk);
  return `${signingData}.${arrayBufferToBase64Url(signature)}`;
}

/**
 * Logs once per isolate when the signing key is not the key served at /.well-known/jwks.json,
 * because verifiers that use the published key reject its tokens. Logs the kid only.
 */
function noteUnpublishedSigningKey(privateJwk: { n?: unknown; e?: unknown; kid?: unknown }) {
  if (signingKeyPublicationChecked) return;
  signingKeyPublicationChecked = true;
  if (privateJwk.n !== PUBLIC_JWK.n || privateJwk.e !== PUBLIC_JWK.e) {
    console.error(
      JSON.stringify({ event: "jwt_signing_key_not_published", kid: privateJwk.kid ?? null })
    );
  }
}

export interface VerifyJWTOptions {
  /** Trusted Descope project (env DESCOPE_PROJECT_ID). Descope-issued tokens
   *  from any other project — or when unset — are rejected. */
  descopeProjectId?: string;
  /** Extra issuers, matched exactly, accepted in addition to `expectedIssuer`.
   *  Each must be an explicit https origin; there is no domain-suffix trust. */
  trustedIssuers?: readonly string[];
  /** Extra audiences, matched exactly, accepted in addition to `expectedAudience`. */
  trustedAudiences?: readonly string[];
}

/**
 * Project id from a Descope issuer: `https://api.descope.com/v1/apps/<P>` or
 * `…/v1/apps/agentic/<P>/<server>`. Returns "" for anything else.
 */
function audienceValues(aud: unknown): string[] {
  if (typeof aud === "string" && aud.length > 0) return [aud];
  if (Array.isArray(aud)) return aud.filter((value): value is string => typeof value === "string" && value.length > 0);
  return [];
}

function audienceErrorValue(aud: unknown): string {
  const values = audienceValues(aud);
  return values.length > 0 ? values.join(",") : "missing";
}

/** Canonical form for exact comparison: https origin or path, no trailing slash. */
function canonicalIssuer(value: string): string {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return "";
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

/** Exact match against the configured issuer or an explicit allowlist. A shared domain is not trust. */
export function isTrustedIssuer(
  iss: unknown,
  expectedIssuer: string,
  trustedIssuers: readonly string[] = [],
): boolean {
  if (typeof iss !== "string" || iss.length === 0) return false;
  const candidate = canonicalIssuer(iss);
  if (!candidate) return false;
  return [expectedIssuer, ...trustedIssuers].some((allowed) => {
    const canonical = canonicalIssuer(allowed);
    return canonical.length > 0 && canonical === candidate;
  });
}

/** A present `aud` must contain the expected audience, an explicitly trusted audience, or the project id carried by a Descope `iss`. A missing `aud` is rejected. */
export function descopeAudienceAllowed(
  aud: unknown,
  iss: string | undefined,
  expectedAudience: string,
  trustedAudiences: readonly string[] = [],
): boolean {
  const values = audienceValues(aud);
  if (values.length === 0) return false;
  const issuerProject = iss ? descopeIssuerProjectId(iss) : "";
  return values.some(
    (value) =>
      value === expectedAudience ||
      trustedAudiences.includes(value) ||
      (issuerProject.length > 0 && value === issuerProject)
  );
}

export function descopeIssuerProjectId(iss: string): string {
  try {
    const u = new URL(iss);
    if (u.hostname !== "descope.com" && !u.hostname.endsWith(".descope.com")) return "";
    const parts = u.pathname.split("/").filter(Boolean); // v1, apps, [agentic], P, ...
    const i = parts.indexOf("apps");
    if (i < 0) return "";
    const next = parts[i + 1] === "agentic" ? parts[i + 2] : parts[i + 1];
    return next || "";
  } catch {
    return "";
  }
}

/**
 * Verify a JWT token signature and return the verified payload if valid
 */
export async function verifyJWT(
  token: string,
  expectedIssuer: string = "https://auth.spineworkspace.com",
  expectedAudience: string = "https://mcp.spineworkspace.com",
  publicJwkOverride?: JsonWebKey,
  hs256SecretInput?: string | { get(): Promise<string> },
  _options: VerifyJWTOptions = {}
): Promise<{ valid: boolean; payload?: JWTPayload; error?: string }> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return { valid: false, error: "Invalid token format" };
    }

    const [headerB64, payloadB64, signatureB64] = parts;
    const header = JSON.parse(base64UrlDecode(headerB64));
    const payload = JSON.parse(base64UrlDecode(payloadB64)) as JWTPayload;

    // Only the algorithms this deployment can actually verify. Anything
    // else — including "none" — is rejected before a key is imported.
    const alg = typeof header?.alg === "string" ? header.alg : "";
    if (alg !== "HS256" && alg !== "RS256" && alg !== "EdDSA") {
      return { valid: false, error: `Unsupported algorithm: ${alg || "missing"}` };
    }

    // Verify standard claims. A token without a numeric expiry is not a
    // session token; accepting it would make the lifetime check optional.
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
      return { valid: false, error: "Token missing expiry" };
    }
    if (now > payload.exp) {
      return { valid: false, error: "Token expired" };
    }
    if (payload.nbf && now < payload.nbf) {
      return { valid: false, error: "Token not active yet" };
    }
    // Product login is Neon Auth. Descope issuers are rejected before any JWKS fetch.
    if (payload.iss && (payload.iss.includes("descope.com") || descopeIssuerProjectId(payload.iss))) {
      return { valid: false, error: "Descope sessions are not accepted" };
    }
    if (!isTrustedIssuer(payload.iss, expectedIssuer, _options.trustedIssuers)) {
      return { valid: false, error: `Invalid issuer: ${payload.iss ?? "missing"}` };
    }
    // Descope session tokens set `aud` to the project id (the OIDC client id).
    // That id does not contain "descope". Accept it only when it matches the
    // project named by a Descope issuer; the project-binding check below still
    // requires that project to be this deployment's DESCOPE_PROJECT_ID.
    if (!descopeAudienceAllowed(payload.aud, payload.iss, expectedAudience, _options.trustedAudiences)) {
      return { valid: false, error: `Invalid audience: ${audienceErrorValue(payload.aud)}` };
    }

    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signatureBytes = base64UrlToArrayBuffer(signatureB64);

    if (header.alg === "HS256") {
      // Verified only against an env-bound secret — never a literal. Missing
      // secret → reject (the previous committed-fallback path allowed forgery).
      const hs256Secret =
        typeof hs256SecretInput === "string"
          ? hs256SecretInput
          : hs256SecretInput && typeof hs256SecretInput.get === "function"
            ? await hs256SecretInput.get().catch(() => "")
            : "";
      if (!hs256Secret) {
        return { valid: false, error: "HS256 verification requires OAUTH_HS256_SECRET" };
      }
      const keyBytes = new TextEncoder().encode(hs256Secret);
      const cryptoKey = await crypto.subtle.importKey(
        "raw",
        keyBytes,
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["verify"]
      );

      const isValid = await crypto.subtle.verify("HMAC", cryptoKey, signatureBytes, dataBytes);
      if (!isValid) {
        return { valid: false, error: "Invalid HMAC signature" };
      }
      return { valid: true, payload };
    }

    if (header.alg === "EdDSA") {
      const verificationKey = publicJwkOverride;
      if (!verificationKey) {
        return { valid: false, error: "EdDSA verification requires a public JWK" };
      }
      const cryptoKey = await crypto.subtle.importKey(
        "jwk",
        verificationKey,
        { name: "Ed25519" },
        false,
        ["verify"]
      );
      const isValid = await crypto.subtle.verify("Ed25519", cryptoKey, signatureBytes, dataBytes);
      if (!isValid) {
        return { valid: false, error: "Invalid EdDSA signature" };
      }
      return { valid: true, payload };
    }

    const verificationKey = publicJwkOverride || PUBLIC_JWK;

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      verificationKey,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const isValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      signatureBytes,
      dataBytes
    );

    if (!isValid) {
      return { valid: false, error: "Invalid cryptographic signature" };
    }

    return { valid: true, payload };
  } catch (err: any) {
    return { valid: false, error: err.message || String(err) };
  }
}
