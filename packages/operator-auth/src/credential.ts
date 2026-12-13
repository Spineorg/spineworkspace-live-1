/**
 * Credential verification for the Platform Console.
 *
 * Presence of a credential is not authentication. This module verifies the
 * caller's credential against a configured issuer and returns a principal only
 * when the signature, issuer and expiry all check out. Every failure mode is
 * explicit so the console can render an honest reason instead of a generic
 * denial.
 *
 * Verifiers, in order of preference:
 *   1. Neon Auth session cookie  → `${NEON_AUTH_URL}/get-session`
 *   2. Bearer JWT                → Neon Auth JWKS (EdDSA) or platform issuer JWKS (RSA)
 *
 * No verifier configured is a distinct outcome (`verifier-unavailable`), not a
 * denial: the console reports that operator sign-in is not provisioned rather
 * than implying the caller was rejected.
 */

import "server-only";

export type CredentialMethod = "neon-auth-session" | "neon-auth-jwt" | "platform-jwt";

export interface VerifiedPrincipal {
  userId: string;
  email?: string;
  name?: string;
  issuer: string;
  method: CredentialMethod;
  expiresAt?: number;
}

export type CredentialFailureCode =
  | "no-credential"
  | "invalid-credential"
  | "expired"
  | "verifier-unavailable";

export interface CredentialFailure {
  ok: false;
  code: CredentialFailureCode;
  detail: string;
}

export type CredentialResult = { ok: true; principal: VerifiedPrincipal } | CredentialFailure;

const JWKS_TTL_MS = 5 * 60 * 1000;

interface CachedJwks {
  keys: JsonWebKey[];
  fetchedAt: number;
}

const jwksCache = new Map<string, CachedJwks>();

function neonAuthBase(): string | null {
  const raw = process.env.NEON_AUTH_URL?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

function platformIssuer(): string | null {
  const raw = process.env.OAUTH_ISSUER?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

function base64UrlToBytes(segment: string): Uint8Array {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function loadJwks(url: string): Promise<JsonWebKey[] | null> {
  const cached = jwksCache.get(url);
  if (cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) return cached.keys;
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const keys =
      body !== null && typeof body === "object" && Array.isArray((body as { keys?: unknown }).keys)
        ? ((body as { keys: JsonWebKey[] }).keys ?? [])
        : [];
    if (keys.length === 0) return null;
    jwksCache.set(url, { keys, fetchedAt: Date.now() });
    return keys;
  } catch {
    return null;
  }
}

async function verifySignature(
  jwk: JsonWebKey,
  signingInput: Uint8Array,
  signature: Uint8Array
): Promise<boolean> {
  // WebCrypto's BufferSource is typed against ArrayBuffer-backed views; the
  // byte arrays here are always freshly allocated, never shared.
  const data = signingInput as unknown as BufferSource;
  const sig = signature as unknown as BufferSource;
  try {
    if (jwk.kty === "OKP" && jwk.crv === "Ed25519") {
      const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
      return await crypto.subtle.verify({ name: "Ed25519" }, key, sig, data);
    }
    if (jwk.kty === "RSA") {
      const key = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );
      return await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, sig, data);
    }
    return false;
  } catch {
    return false;
  }
}

interface JwtVerification {
  payload: Record<string, unknown>;
  issuer: string;
  method: CredentialMethod;
}

async function verifyJwt(token: string): Promise<JwtVerification | CredentialFailure> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, code: "invalid-credential", detail: "Token is not a three-part JWT." };
  }

  const header = decodeJsonSegment(parts[0]);
  const payload = decodeJsonSegment(parts[1]);
  if (!header || !payload) {
    return { ok: false, code: "invalid-credential", detail: "Token header or payload is unreadable." };
  }

  const neonBase = neonAuthBase();
  const issuer = platformIssuer();
  const candidates: Array<{ jwksUrl: string; issuer: string; method: CredentialMethod }> = [];
  if (neonBase) {
    candidates.push({
      jwksUrl: `${neonBase}/.well-known/jwks.json`,
      issuer: neonBase,
      method: "neon-auth-jwt",
    });
  }
  if (issuer) {
    candidates.push({
      jwksUrl: `${issuer}/.well-known/jwks.json`,
      issuer,
      method: "platform-jwt",
    });
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      code: "verifier-unavailable",
      detail: "No token issuer is configured for this deployment.",
    };
  }

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToBytes(parts[2]);
  const kid = typeof header.kid === "string" ? header.kid : undefined;

  for (const candidate of candidates) {
    const keys = await loadJwks(candidate.jwksUrl);
    if (!keys) continue;
    const matching = kid ? keys.filter((key) => (key as { kid?: string }).kid === kid) : keys;
    for (const jwk of matching.length > 0 ? matching : keys) {
      if (await verifySignature(jwk, signingInput, signature)) {
        const exp = typeof payload.exp === "number" ? payload.exp : undefined;
        if (exp !== undefined && exp * 1000 <= Date.now()) {
          return { ok: false, code: "expired", detail: "Token has expired." };
        }
        return { payload, issuer: candidate.issuer, method: candidate.method };
      }
    }
  }

  return {
    ok: false,
    code: "invalid-credential",
    detail: "Token signature did not verify against any configured issuer.",
  };
}

function principalFromPayload(
  payload: Record<string, unknown>,
  issuer: string,
  method: CredentialMethod
): CredentialResult {
  const userId =
    typeof payload.sub === "string" && payload.sub.trim()
      ? payload.sub.trim()
      : typeof payload.userId === "string" && payload.userId.trim()
        ? payload.userId.trim()
        : null;
  if (!userId) {
    return { ok: false, code: "invalid-credential", detail: "Token carries no subject claim." };
  }
  return {
    ok: true,
    principal: {
      userId,
      email: typeof payload.email === "string" ? payload.email : undefined,
      name: typeof payload.name === "string" ? payload.name : undefined,
      issuer,
      method,
      expiresAt: typeof payload.exp === "number" ? payload.exp * 1000 : undefined,
    },
  };
}

function sessionCookieHeader(request: Request): string | null {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  const pairs = cookie
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.includes("session_token"));
  return pairs.length > 0 ? pairs.join("; ") : null;
}

async function verifyNeonAuthSession(request: Request): Promise<CredentialResult | null> {
  const base = neonAuthBase();
  if (!base) return null;
  const cookie = sessionCookieHeader(request);
  if (!cookie) return null;

  try {
    const res = await fetch(`${base}/get-session`, {
      headers: { cookie, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        ok: false,
        code: "invalid-credential",
        detail: `Session lookup returned HTTP ${res.status}.`,
      };
    }
    const body: unknown = await res.json();
    if (body === null) {
      return { ok: false, code: "invalid-credential", detail: "Session is not active." };
    }
    const record = body as Record<string, unknown>;
    const user = (record.user ?? null) as Record<string, unknown> | null;
    const userId = typeof user?.id === "string" ? user.id : null;
    if (!userId) {
      return { ok: false, code: "invalid-credential", detail: "Session carries no user." };
    }
    const expiresAt =
      typeof record.expiresAt === "string" ? Date.parse(record.expiresAt) : undefined;
    if (expiresAt !== undefined && Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
      return { ok: false, code: "expired", detail: "Session has expired." };
    }
    return {
      ok: true,
      principal: {
        userId,
        email: typeof user?.email === "string" ? user.email : undefined,
        name: typeof user?.name === "string" ? user.name : undefined,
        issuer: base,
        method: "neon-auth-session",
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
      },
    };
  } catch {
    return {
      ok: false,
      code: "verifier-unavailable",
      detail: "Session verification endpoint is unreachable.",
    };
  }
}

/**
 * Verify the caller's credential. Returns a principal only on a verified
 * signature/session; every other path returns a typed failure.
 */
export async function verifyCredential(request: Request): Promise<CredentialResult> {
  const authorization = request.headers.get("authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

  if (bearer) {
    const verified = await verifyJwt(bearer);
    if ("ok" in verified) return verified;
    return principalFromPayload(verified.payload, verified.issuer, verified.method);
  }

  const session = await verifyNeonAuthSession(request);
  if (session) return session;

  if (!neonAuthBase() && !platformIssuer()) {
    return {
      ok: false,
      code: "verifier-unavailable",
      detail: "No identity issuer is configured for this deployment.",
    };
  }

  return {
    ok: false,
    code: "no-credential",
    detail: "No bearer token or operator session cookie was presented.",
  };
}
