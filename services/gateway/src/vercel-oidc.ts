/**
 * Verifies a Vercel OIDC workload token presented by a Spine service running in
 * Vercel (the `connect` runtime). This is a service identity, never a human
 * session: it is accepted only on the service surface it was configured for.
 *
 * Trust is exact and configured: one issuer (team issuer mode), one custom
 * audience bound to this surface, an allowlist of subjects
 * (`owner:<team>:project:<project>:environment:<env>`), and the matching
 * project and owner ids. Missing configuration fails closed.
 */
import { verifyJWT } from "./lib/jwt";

export interface VercelOidcPolicy {
  readonly issuer: string;
  readonly audience: string;
  readonly subjects: readonly string[];
  readonly projectId: string;
  readonly ownerId: string;
}

export interface VercelOidcConfig {
  VERCEL_OIDC_ISSUER?: string;
  CONNECT_SERVICE_AUDIENCE?: string;
  CONNECT_SERVICE_SUBJECTS?: string;
  VERCEL_CONNECT_PROJECT_ID?: string;
  VERCEL_CONNECT_OWNER_ID?: string;
}

export type VercelServiceIdentity = { readonly subject: string; readonly environment: string };
export type VercelOidcResult =
  | { ok: true; identity: VercelServiceIdentity }
  | { ok: false; status: 401 | 503; code: string };

const ISSUER = /^https:\/\/oidc\.vercel\.com\/[a-z0-9][a-z0-9-]{0,62}$/;
const SUBJECT = /^owner:[a-z0-9][a-z0-9-]{0,62}:project:[a-z0-9][a-z0-9._-]{0,99}:environment:(production|preview|development)$/;
/** Vercel issues OIDC tokens for at most an hour; refuse anything that claims more. */
const MAX_TOKEN_LIFETIME_SECONDS = 2 * 60 * 60;
const JWKS_TTL_MS = 10 * 60 * 1000;
const JWKS_REFRESH_FLOOR_MS = 60 * 1000;

export function vercelOidcPolicy(config: VercelOidcConfig): VercelOidcPolicy | null {
  const issuer = config.VERCEL_OIDC_ISSUER?.trim() ?? "";
  const audience = config.CONNECT_SERVICE_AUDIENCE?.trim() ?? "";
  const projectId = config.VERCEL_CONNECT_PROJECT_ID?.trim() ?? "";
  const ownerId = config.VERCEL_CONNECT_OWNER_ID?.trim() ?? "";
  const subjects = (config.CONNECT_SERVICE_SUBJECTS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  let audienceUrl: URL | null = null;
  try { audienceUrl = new URL(audience); } catch { audienceUrl = null; }
  if (!ISSUER.test(issuer) || !audienceUrl || audienceUrl.protocol !== "https:" ||
      !/^prj_[A-Za-z0-9]{8,64}$/.test(projectId) || !/^team_[A-Za-z0-9]{8,64}$/.test(ownerId) ||
      subjects.length === 0 || !subjects.every((subject) => SUBJECT.test(subject))) {
    return null;
  }
  return { issuer, audience, subjects, projectId, ownerId };
}

type Jwk = { kty?: unknown; kid?: unknown; n?: unknown; e?: unknown; use?: unknown };
type CachedJwks = { keys: Jwk[]; fetchedAt: number };
const jwksCache = new Map<string, CachedJwks>();

/** Test seam: forget cached keys. */
export function clearVercelJwksCache(): void {
  jwksCache.clear();
}

async function loadJwks(issuer: string, fetchImpl: typeof fetch, now: number, force: boolean): Promise<Jwk[] | null> {
  const cached = jwksCache.get(issuer);
  if (cached && now - cached.fetchedAt < (force ? JWKS_REFRESH_FLOOR_MS : JWKS_TTL_MS)) return cached.keys;
  try {
    const response = await fetchImpl(`${issuer}/.well-known/jwks`, {
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return cached?.keys ?? null;
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) return cached?.keys ?? null;
    const keys = body.keys.filter((key): key is Jwk => Boolean(key) && typeof key === "object");
    jwksCache.set(issuer, { keys, fetchedAt: now });
    return keys;
  } catch {
    return cached?.keys ?? null;
  }
}

function decodeSegment(segment: string): Record<string, unknown> | null {
  try {
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
    const value = JSON.parse(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

export async function verifyVercelServiceToken(
  authorization: string | null,
  policy: VercelOidcPolicy | null,
  options: { fetch?: typeof fetch; now?: () => number } = {}
): Promise<VercelOidcResult> {
  if (!policy) return { ok: false, status: 503, code: "service_identity_unconfigured" };
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization ?? "");
  if (!match) return { ok: false, status: 401, code: "service_identity_required" };
  const token = match[1];
  const header = decodeSegment(token.split(".")[0]);
  // Only RS256 with a named key. verifyJWT must never fall back to another key.
  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid || header.kid.length > 200) {
    return { ok: false, status: 401, code: "service_identity_invalid" };
  }
  const now = (options.now ?? Date.now)();
  const fetchImpl = options.fetch ?? fetch;
  let keys = await loadJwks(policy.issuer, fetchImpl, now, false);
  let key = keys?.find((candidate) => candidate.kid === header.kid);
  if (!key) {
    keys = await loadJwks(policy.issuer, fetchImpl, now, true);
    key = keys?.find((candidate) => candidate.kid === header.kid);
  }
  if (!keys) return { ok: false, status: 503, code: "service_identity_keys_unavailable" };
  if (!key || key.kty !== "RSA" || typeof key.n !== "string" || typeof key.e !== "string" ||
      (key.use !== undefined && key.use !== "sig")) {
    return { ok: false, status: 401, code: "service_identity_invalid" };
  }
  const verified = await verifyJWT(token, policy.issuer, policy.audience,
    { kty: "RSA", n: key.n, e: key.e } as JsonWebKey);
  if (!verified.valid || !verified.payload) return { ok: false, status: 401, code: "service_identity_invalid" };
  const payload = verified.payload as Record<string, unknown>;
  const issuedAt = typeof payload.iat === "number" ? payload.iat : NaN;
  const expiresAt = typeof payload.exp === "number" ? payload.exp : NaN;
  const subject = typeof payload.sub === "string" ? payload.sub : "";
  const environment = typeof payload.environment === "string" ? payload.environment : "";
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt - issuedAt > MAX_TOKEN_LIFETIME_SECONDS ||
      issuedAt > Math.floor(now / 1000) + 60) {
    return { ok: false, status: 401, code: "service_identity_invalid" };
  }
  if (!policy.subjects.includes(subject) || !subject.endsWith(`:environment:${environment}`) ||
      payload.project_id !== policy.projectId || payload.owner_id !== policy.ownerId) {
    return { ok: false, status: 401, code: "service_identity_forbidden" };
  }
  return { ok: true, identity: { subject, environment } };
}
