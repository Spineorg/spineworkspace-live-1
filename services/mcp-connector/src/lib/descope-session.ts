/**
 * Descope session JWT verification for the public OAuth consent flow.
 *
 * Verifies RS256 session JWTs issued by Descope against the project's JWKS.
 * This is the server-side membership binding required before an OAuth
 * authorization code may be issued to an external client: the user's tenant
 * is derived from the VERIFIED token, never from client-supplied headers or
 * form fields.
 *
 * No Descope management key is required — session JWT verification only needs
 * the project's public JWKS at https://api.descope.com/{projectId}/.well-known/jwks.json
 */

export interface VerifiedDescopeSession {
  userId: string;
  email?: string;
  name?: string;
  roles: string[];
  /** Tenant IDs the user is a member of, from the verified `tenants` claim. */
  tenantIds: string[];
}

interface DescopeJwk {
  kty: string;
  kid: string;
  alg?: string;
  n: string;
  e: string;
}

interface JwkCacheEntry {
  keys: DescopeJwk[];
  expiresAt: number;
}

const JWKS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const jwksCache = new Map<string, JwkCacheEntry>();

function base64UrlToBytes(value: string): Uint8Array {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function decodeJsonSegment<T>(segment: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as T;
}

async function fetchJwks(projectId: string, baseUrl: string): Promise<DescopeJwk[]> {
  const cached = jwksCache.get(projectId);
  if (cached && Date.now() < cached.expiresAt) return cached.keys;

  const response = await fetch(`${baseUrl}/${projectId}/.well-known/jwks.json`);
  if (!response.ok) {
    throw new Error(`Descope JWKS fetch failed: ${response.status}`);
  }
  const body = (await response.json()) as { keys?: DescopeJwk[] };
  const keys = body.keys ?? [];
  jwksCache.set(projectId, { keys, expiresAt: Date.now() + JWKS_CACHE_TTL_MS });
  return keys;
}

async function verifyRs256(token: string, jwk: DescopeJwk): Promise<boolean> {
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature) return false;

  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const data = new TextEncoder().encode(`${header}.${payload}`);
  const sig = base64UrlToBytes(signature);
  return crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    sig.buffer as ArrayBuffer,
    data.buffer as ArrayBuffer
  );
}

/**
 * Extract a Descope session token from a request.
 * Checks, in order: Authorization: Bearer header, `DS` cookie, and an
 * optional explicit form/query value passed by the caller.
 */
export function extractDescopeSessionToken(
  request: Request,
  explicitToken?: string | null
): string | null {
  const authHeader = request.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const cookieHeader = request.headers.get("Cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "DS" && rest.length > 0) {
      const value = rest.join("=").trim();
      if (value) return value;
    }
  }

  if (explicitToken && explicitToken.trim().length > 0) return explicitToken.trim();
  return null;
}

/**
 * Verify a Descope session JWT and return the verified principal.
 * Returns null when the token is missing, malformed, expired, signed by an
 * unknown key, or issued for a different project.
 */
export async function verifyDescopeSession(
  token: string,
  projectId: string,
  options: { baseUrl?: string; now?: number } = {}
): Promise<VerifiedDescopeSession | null> {
  const baseUrl = (options.baseUrl || "https://api.descope.com").replace(/\/$/, "");
  const now = options.now ?? Date.now();

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
  } catch {
    return null;
  }

  if (header.alg !== "RS256") return null;

  // Expiry check
  const exp = typeof payload.exp === "number" ? payload.exp : 0;
  if (!exp || exp * 1000 < now) return null;

  // Issuer must belong to this Descope project. Descope issuers are either
  // the bare project id or a URL ending in /{projectId}.
  const iss = typeof payload.iss === "string" ? payload.iss : "";
  if (!(iss === projectId || iss.endsWith(`/${projectId}`))) return null;

  let keys: DescopeJwk[];
  try {
    keys = await fetchJwks(projectId, baseUrl);
  } catch {
    return null;
  }

  const jwk = header.kid ? keys.find((k) => k.kid === header.kid) : undefined;
  if (!jwk) return null;

  let valid = false;
  try {
    valid = await verifyRs256(token, jwk);
  } catch {
    valid = false;
  }
  if (!valid) return null;

  // Descope session JWTs carry tenants as an object keyed by tenant id.
  const tenantsClaim = payload.tenants;
  const tenantIds =
    tenantsClaim && typeof tenantsClaim === "object" && !Array.isArray(tenantsClaim)
      ? Object.keys(tenantsClaim as Record<string, unknown>)
      : Array.isArray(tenantsClaim)
        ? (tenantsClaim as unknown[]).filter((t): t is string => typeof t === "string")
        : [];

  const rolesClaim = payload.roles;
  const roles = Array.isArray(rolesClaim)
    ? (rolesClaim as unknown[]).filter((r): r is string => typeof r === "string")
    : [];

  return {
    userId: typeof payload.sub === "string" ? payload.sub : "",
    email: typeof payload.email === "string" ? payload.email : undefined,
    name: typeof payload.name === "string" ? payload.name : undefined,
    roles,
    tenantIds,
  };
}
