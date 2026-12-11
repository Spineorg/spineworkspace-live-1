/**
 * Product session verification for Neon Auth (managed Better Auth).
 *
 * The issuer base URL comes from NEON_AUTH_URL (NEON_AUTH_BASE_URL is accepted
 * as the same setting). The JWKS document is `${base}/.well-known/jwks.json`.
 * Do not hardcode the host.
 */

import { membershipTenantIdsFromClaims } from "./tenant-authority";

export interface NeonAuthClaims {
  sub: string;
  email?: string;
  /** Explicit issuer assertion only; a signed email string is not verification. */
  emailVerified?: boolean;
  name?: string;
  role?: string;
  exp?: number;
  iat?: number;
  iss?: string;
  tenantId?: string;
  /** Signed membership hints, never durable access or an active selection. */
  membershipTenantIds: readonly string[];
}

interface NeonJwk {
  kty?: string;
  kid?: string;
  crv?: string;
  x?: string;
  n?: string;
  e?: string;
  alg?: string;
}

const JWKS_TTL_MS = 10 * 60 * 1000;
const jwksCache = new Map<string, { at: number; keys: NeonJwk[] }>();

export function clearNeonAuthJwksCache(): void {
  jwksCache.clear();
}

export function normalizeNeonAuthBaseUrl(value: string | undefined | null): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function neonAuthBaseUrlFromEnv(env: {
  NEON_AUTH_URL?: string;
  NEON_AUTH_BASE_URL?: string;
  NEXT_PUBLIC_NEON_AUTH_URL?: string;
}): string | null {
  return normalizeNeonAuthBaseUrl(
    env.NEON_AUTH_URL || env.NEON_AUTH_BASE_URL || env.NEXT_PUBLIC_NEON_AUTH_URL,
  );
}

export function neonAuthJwksUrl(baseUrl: string): string {
  return `${baseUrl}/.well-known/jwks.json`;
}

function issuerAllowed(iss: string | undefined, baseUrl: string): boolean {
  if (!iss) return false;
  if (iss === baseUrl) return true;
  try {
    const issuer = new URL(iss);
    const base = new URL(baseUrl);
    return issuer.origin === base.origin && (iss === base.origin || iss === baseUrl);
  } catch {
    return false;
  }
}

function audienceAllowed(aud: unknown, baseUrl: string): boolean {
  const values = Array.isArray(aud) ? aud : aud ? [aud] : [];
  if (values.length === 0) return false;
  const origin = new URL(baseUrl).origin;
  return values.every((value) => typeof value === "string") && values.some((value) => value === baseUrl || value === origin);
}

function bytesFromBase64Url(value: string): ArrayBuffer {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return buffer;
}

function decodeJson<T>(segment: string): T {
  return JSON.parse(new TextDecoder().decode(bytesFromBase64Url(segment))) as T;
}

function tenantFromPayload(payload: Record<string, unknown>, membershipTenantIds: readonly string[]): string | undefined {
  if (typeof payload.dct === "string" && payload.dct) return payload.dct;
  if (typeof payload.tenant_id === "string" && payload.tenant_id) return payload.tenant_id;
  // Membership lists are not an active selection. Only a unique membership
  // can imply a choice; multiple claims require an explicit verified choice.
  return membershipTenantIds.length === 1 ? membershipTenantIds[0] : undefined;
}

async function fetchJwks(baseUrl: string, fetchImpl: typeof fetch): Promise<NeonJwk[]> {
  const cached = jwksCache.get(baseUrl);
  if (cached && Date.now() - cached.at < JWKS_TTL_MS) return cached.keys;
  const response = await fetchImpl(neonAuthJwksUrl(baseUrl), { headers: { accept: "application/json" } });
  if (!response.ok) return [];
  const body = (await response.json()) as { keys?: NeonJwk[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(baseUrl, { at: Date.now(), keys });
  return keys;
}

async function verifyEd25519(signingInput: string, signature: string, jwk: NeonJwk): Promise<boolean> {
  if (jwk.kty !== "OKP" || !jwk.x || (jwk.crv && jwk.crv !== "Ed25519")) return false;
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "OKP", crv: "Ed25519", x: jwk.x },
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  const encoded = new TextEncoder().encode(signingInput);
  const data = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(data).set(encoded);
  return crypto.subtle.verify({ name: "Ed25519" }, key, bytesFromBase64Url(signature), data);
}

async function verifyRs256(signingInput: string, signature: string, jwk: NeonJwk): Promise<boolean> {
  if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) return false;
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256" },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const encoded = new TextEncoder().encode(signingInput);
  const data = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(data).set(encoded);
  return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytesFromBase64Url(signature), data);
}

/** Verify a Neon Auth session JWT against the configured issuer's JWKS. */
export async function verifyNeonAuthJwt(
  token: string,
  baseUrlInput: string,
  options: { fetchImpl?: typeof fetch; now?: number } = {},
): Promise<NeonAuthClaims | null> {
  const baseUrl = normalizeNeonAuthBaseUrl(baseUrlInput);
  if (!baseUrl) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeJson(parts[0]);
    payload = decodeJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== "EdDSA" && header.alg !== "RS256") return null;
  const iss = typeof payload.iss === "string" ? payload.iss : undefined;
  if (!issuerAllowed(iss, baseUrl)) return null;
  if (!audienceAllowed(payload.aud, baseUrl)) return null;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === "number" ? payload.exp : 0;
  if (!exp || exp <= now) return null;
  if (typeof payload.nbf === "number" && payload.nbf > now) return null;
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  if (!sub) return null;
  let keys: NeonJwk[];
  try {
    keys = await fetchJwks(baseUrl, options.fetchImpl ?? fetch);
  } catch {
    return null;
  }
  const jwk = header.kid ? keys.find((key) => key.kid === header.kid) : keys.length === 1 ? keys[0] : undefined;
  if (!jwk) return null;
  const signingInput = `${parts[0]}.${parts[1]}`;
  const valid = await (header.alg === "EdDSA" ? verifyEd25519(signingInput, parts[2], jwk) : verifyRs256(signingInput, parts[2], jwk)).catch(() => false);
  if (!valid) return null;
  const membershipTenantIds = membershipTenantIdsFromClaims(payload);
  return {
    sub,
    email: typeof payload.email === "string" ? payload.email : undefined,
    emailVerified: payload.emailVerified === true && payload.email_verified !== false ||
      payload.email_verified === true && payload.emailVerified !== false,
    name: typeof payload.name === "string" ? payload.name : undefined,
    role: typeof payload.role === "string" ? payload.role : undefined,
    exp,
    iat: typeof payload.iat === "number" ? payload.iat : undefined,
    iss,
    tenantId: tenantFromPayload(payload, membershipTenantIds),
    membershipTenantIds,
  };
}
