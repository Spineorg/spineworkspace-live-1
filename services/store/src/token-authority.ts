/**
 * Store request authority.
 *
 * A bearer is trusted only after a signature check. A service caller is
 * trusted only with a short-lived assertion whose tenant is inside the
 * signature. `x-tenant-id` may confirm that tenant. It never selects one.
 */

export const STORE_ASSERTION_AUDIENCE = "spineworkspace-store";
export const STORE_ASSERTION_HEADER = "x-store-assertion";

export interface StoreAuthEnv {
  SERVICE_SECRET?: string;
  OAUTH_HS256_SECRET?: string;
  OAUTH_ISSUER?: string;
  OAUTH_RESOURCE?: string;
  DESCOPE_PROJECT_ID?: string;
  /** Expected aud for Descope-issued RS256 tokens. Defaults to the project id. */
  DESCOPE_AUDIENCE?: string;
}

export type StoreAuthFailure = {
  ok: false;
  status: 401 | 403;
  code: string;
  error: string;
};

export type StoreAuthSuccess = {
  ok: true;
  tenantId: string;
  principalId: string;
};

const descopeJwksCache = new Map<string, { at: number; keys: JsonWebKey[] }>();
const DESCOPE_JWKS_TTL_MS = 10 * 60 * 1000;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(segment: string): Record<string, unknown> | null {
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(segment));
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function claimString(payload: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return new Uint8Array(signature);
}

function descopeIssuerProjectId(iss: string): string {
  try {
    const url = new URL(iss);
    if (url.hostname !== "descope.com" && !url.hostname.endsWith(".descope.com")) return "";
    const parts = url.pathname.split("/").filter(Boolean);
    const apps = parts.indexOf("apps");
    if (apps < 0) return "";
    const next = parts[apps + 1] === "agentic" ? parts[apps + 2] : parts[apps + 1];
    return next || "";
  } catch {
    return "";
  }
}

function expiryFailure(payload: Record<string, unknown>): StoreAuthFailure | null {
  const now = Math.floor(Date.now() / 1000);
  const exp = payload.exp;
  const nbf = payload.nbf;
  if (typeof exp !== "number" || now >= exp) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Token expired" };
  }
  if (typeof nbf === "number" && now < nbf) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Token not active yet" };
  }
  return null;
}

function verifiedMemberships(payload: Record<string, unknown>): string[] {
  const explicit = claimString(payload, ["tenant_id", "tenantId", "dct"]);
  if (explicit) return [explicit];
  const raw = payload.tenants;
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  }
  if (raw && typeof raw === "object") return Object.keys(raw);
  return [];
}

function selectTenant(
  memberships: string[],
  headerTenantId: string
): { tenantId: string } | StoreAuthFailure {
  const unique = [...new Set(memberships)];
  if (unique.length === 0) {
    return { ok: false, status: 403, code: "TENANT_REQUIRED", error: "No tenant context" };
  }
  if (headerTenantId && !unique.includes(headerTenantId)) {
    return { ok: false, status: 403, code: "TENANT_MISMATCH", error: "Tenant mismatch" };
  }
  if (headerTenantId) return { tenantId: headerTenantId };
  if (unique.length === 1) return { tenantId: unique[0] };
  return { ok: false, status: 403, code: "TENANT_REQUIRED", error: "No tenant context" };
}

async function descopeJwk(projectId: string, kid?: string): Promise<JsonWebKey | null> {
  let entry = descopeJwksCache.get(projectId);
  if (!entry || Date.now() - entry.at > DESCOPE_JWKS_TTL_MS) {
    const response = await fetch(
      `https://api.descope.com/${encodeURIComponent(projectId)}/.well-known/jwks.json`
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { keys?: JsonWebKey[] };
    entry = { at: Date.now(), keys: body.keys || [] };
    descopeJwksCache.set(projectId, entry);
  }
  if (kid) return entry.keys.find((key) => (key as { kid?: string }).kid === kid) || null;
  return entry.keys.length === 1 ? entry.keys[0] : null;
}

function audienceMatches(payload: Record<string, unknown>, expected: string): boolean {
  const audience = payload.aud;
  if (typeof audience === "string") return audience === expected;
  if (Array.isArray(audience)) return audience.some((item) => item === expected);
  return false;
}

/** HS256 tokens are bound to the configured issuer and audience. */
function hs256Binding(payload: Record<string, unknown>, env: StoreAuthEnv): StoreAuthFailure | null {
  const issuer = env.OAUTH_ISSUER?.trim() || "";
  const audience = env.OAUTH_RESOURCE?.trim() || "";
  if (!issuer || !audience) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  if (claimString(payload, ["iss"]) !== issuer || !audienceMatches(payload, audience)) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  return null;
}

async function verifyHs256(
  signingInput: string,
  signature: Uint8Array,
  secret: string
): Promise<boolean> {
  const expected = await hmacSha256(secret, signingInput);
  return timingSafeEqual(expected, signature);
}

async function verifyRs256(
  signingInput: string,
  signature: Uint8Array,
  jwk: JsonWebKey
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    signature as BufferSource,
    new TextEncoder().encode(signingInput)
  );
}

export async function verifyBearerToken(
  token: string,
  env: StoreAuthEnv,
  headerTenantId = ""
): Promise<StoreAuthSuccess | StoreAuthFailure> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJson(headerPart);
  const payload = decodeJson(payloadPart);
  if (!header || !payload) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  const alg = claimString(header, ["alg"]);
  if (!alg || alg === "none") {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }

  const signingInput = `${headerPart}.${payloadPart}`;
  let signature: Uint8Array;
  try {
    signature = base64UrlToBytes(signaturePart);
  } catch {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }

  if (alg === "HS256") {
    const secret = env.OAUTH_HS256_SECRET?.trim() || "";
    if (!secret) {
      return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
    }
    const valid = await verifyHs256(signingInput, signature, secret);
    if (!valid) {
      return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
    }
    const bound = hs256Binding(payload, env);
    if (bound) return bound;
  } else if (alg === "RS256") {
    const projectId = env.DESCOPE_PROJECT_ID?.trim() || "";
    const issuer = claimString(payload, ["iss"]);
    if (!projectId || descopeIssuerProjectId(issuer) !== projectId) {
      return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
    }
    // Descope session JWTs carry the project id as aud. A token minted for
    // another application or resource is rejected before its key is fetched.
    const expectedAudience = env.DESCOPE_AUDIENCE?.trim() || projectId;
    if (!audienceMatches(payload, expectedAudience)) {
      return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
    }
    const jwk = await descopeJwk(projectId, claimString(header, ["kid"]));
    if (!jwk) {
      return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
    }
    const valid = await verifyRs256(signingInput, signature, jwk);
    if (!valid) {
      return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
    }
  } else {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }

  const expired = expiryFailure(payload);
  if (expired) return expired;
  const principalId = claimString(payload, ["sub"]);
  if (!principalId) {
    return { ok: false, status: 401, code: "PRINCIPAL_REQUIRED", error: "Unauthorized" };
  }
  const selected = selectTenant(verifiedMemberships(payload), headerTenantId);
  if ("ok" in selected) return selected;
  return { ok: true, tenantId: selected.tenantId, principalId };
}

export async function mintStoreAssertion(
  secret: string,
  tenantId: string,
  ttlSeconds = 120,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<string> {
  const payload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        tenant_id: tenantId,
        aud: STORE_ASSERTION_AUDIENCE,
        exp: nowSeconds + ttlSeconds,
      })
    )
  );
  const signature = bytesToBase64Url(await hmacSha256(secret, payload));
  return `${payload}.${signature}`;
}

export async function verifyStoreAssertion(
  assertion: string,
  env: StoreAuthEnv,
  headerTenantId = ""
): Promise<StoreAuthSuccess | StoreAuthFailure> {
  const secret = env.SERVICE_SECRET?.trim() || "";
  if (!secret) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  const dot = assertion.lastIndexOf(".");
  if (dot <= 0) {
    return { ok: false, status: 401, code: "STORE_ASSERTION_REQUIRED", error: "Unauthorized" };
  }
  const payloadPart = assertion.slice(0, dot);
  const signaturePart = assertion.slice(dot + 1);
  let signature: Uint8Array;
  try {
    signature = base64UrlToBytes(signaturePart);
  } catch {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  const expected = await hmacSha256(secret, payloadPart);
  if (!timingSafeEqual(expected, signature)) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  const payload = decodeJson(payloadPart);
  if (!payload || payload.aud !== STORE_ASSERTION_AUDIENCE) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", error: "Unauthorized" };
  }
  const expired = expiryFailure(payload);
  if (expired) return expired;
  const tenantId = claimString(payload, ["tenant_id"]);
  if (!tenantId) {
    return { ok: false, status: 403, code: "TENANT_REQUIRED", error: "No tenant context" };
  }
  if (headerTenantId && headerTenantId !== tenantId) {
    return { ok: false, status: 403, code: "TENANT_MISMATCH", error: "Tenant mismatch" };
  }
  return { ok: true, tenantId, principalId: "service:store" };
}
