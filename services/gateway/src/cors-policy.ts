export const DEFAULT_CORS_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
export const DEFAULT_CORS_HEADERS =
  "Authorization, X-MCP-Key, Content-Type, x-tenant-id, x-expected-workspace-id, x-user-id, x-idempotency-key, x-correlation-id, x-view-context, x-approval-token";

export function parseAllowedOrigins(value?: string): string[] {
  return (value ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

// ── Public-form CORS (route-scoped, credential-less) ─────────────────────────
// The two PUBLIC form routes — POST /api/v1/public/contact and
// POST /api/v1/public/newsletter — are the ONLY gateway surface the public
// marketing website (spineworkspace.com) may call cross-origin, and it calls
// them WITHOUT credentials. This lane is deliberately separate from the
// app-origin ALLOWED_ORIGINS lane: app origins keep their credentialed grant on
// every route; website origins get a credential-less grant on these two routes
// and nothing else. See docs/evidence/2026-10-22/gateway-public-form-cors.md.

/** The two public form paths, exact match only. */
export const PUBLIC_FORM_PATHS: readonly string[] = [
  "/api/v1/public/contact",
  "/api/v1/public/newsletter",
];

export function isPublicFormPath(path: string): boolean {
  return PUBLIC_FORM_PATHS.includes(path);
}

/** Only the header the form actually sends; no Authorization, no custom headers. */
const PUBLIC_FORM_CORS_HEADERS = "Content-Type";
const PUBLIC_FORM_CORS_METHODS = "POST, OPTIONS";
const PUBLIC_FORM_CORS_MAX_AGE = "600";

/**
 * Resolve an EXACT website origin against the route-scoped public-form
 * allowlist. Reuses resolveCorsOrigin, so matching is exact-string only
 * (trailing slash normalised, no substring/suffix matching) — near-miss
 * origins such as http://spineworkspace.com, https://evil-spineworkspace.com
 * and https://spineworkspace.com.evil.com never match.
 */
export function resolvePublicFormOrigin(
  request: Request,
  publicFormOrigins: readonly string[]
): string {
  return resolveCorsOrigin(request, publicFormOrigins);
}

/**
 * Apply the credential-less public-form CORS grant to a response, when the
 * request Origin is an exact match in the public-form allowlist. NEVER sets
 * Access-Control-Allow-Credentials. No-op (returns the response unchanged)
 * when the origin does not match — so app-origin and every other behaviour is
 * untouched.
 */
export function applyPublicFormCors(
  response: Response,
  request: Request,
  publicFormOrigins: readonly string[]
): Response {
  const origin = resolvePublicFormOrigin(request, publicFormOrigins);
  if (!origin) return response;
  response.headers.set("Access-Control-Allow-Origin", origin);
  response.headers.set("Vary", "Origin");
  // Deliberately NO Access-Control-Allow-Credentials for website origins.
  return response;
}

/**
 * Build the OPTIONS preflight response for a public form route when the Origin
 * is an exact match in the public-form allowlist. Returns null when the origin
 * does not match, so the caller falls through to the normal preflight path
 * (which, for a website origin on these routes, grants nothing).
 */
export function publicFormPreflight(
  request: Request,
  publicFormOrigins: readonly string[]
): Response | null {
  const origin = resolvePublicFormOrigin(request, publicFormOrigins);
  if (!origin) return null;
  const response = new Response(null, { status: 204 });
  response.headers.set("Access-Control-Allow-Origin", origin);
  response.headers.set("Vary", "Origin");
  response.headers.set("Access-Control-Allow-Methods", PUBLIC_FORM_CORS_METHODS);
  response.headers.set("Access-Control-Allow-Headers", PUBLIC_FORM_CORS_HEADERS);
  response.headers.set("Access-Control-Max-Age", PUBLIC_FORM_CORS_MAX_AGE);
  // Deliberately NO Access-Control-Allow-Credentials for website origins.
  return response;
}

export function resolveCorsOrigin(request: Request, allowedOrigins: readonly string[]): string {
  const requestOrigin = request.headers.get("Origin")?.trim().replace(/\/$/, "") ?? "";
  return requestOrigin && allowedOrigins.includes(requestOrigin) ? requestOrigin : "";
}

export function applyCorsHeaders(
  response: Response,
  request: Request,
  allowedOrigins: readonly string[],
  options: { credentials?: boolean } = {}
): Response {
  const corsOrigin = resolveCorsOrigin(request, allowedOrigins);
  if (!corsOrigin) return response;

  response.headers.set("Access-Control-Allow-Origin", corsOrigin);
  response.headers.set("Vary", "Origin");
  if (options.credentials) response.headers.set("Access-Control-Allow-Credentials", "true");
  return response;
}

export function corsPreflight(
  request: Request,
  allowedOrigins: readonly string[],
  options: { credentials?: boolean } = {}
): Response {
  const response = new Response(null, { status: 200 });
  applyCorsHeaders(response, request, allowedOrigins, options);
  response.headers.set("Access-Control-Allow-Methods", DEFAULT_CORS_METHODS);
  response.headers.set("Access-Control-Allow-Headers", DEFAULT_CORS_HEADERS);
  response.headers.set("Access-Control-Max-Age", "86400");
  return response;
}

/**
 * Normalize credentialed CORS on a finished response.
 *
 * Browser clients call the Gateway with `credentials: "include"`; the
 * preflight already advertises `Access-Control-Allow-Credentials: true`, but
 * many route handlers set only `Access-Control-Allow-Origin`, so the actual
 * response was rejected by the browser. This adds the credentials flag (and
 * `Vary: Origin`) ONLY when the response echoes the exact request Origin AND
 * that origin is explicitly allowlisted — it never admits a new origin, and
 * wildcard (`*`) responses are left untouched. An empty ACAO (no origin
 * resolved) is removed together with any stray credentials grant.
 */
export function ensureCredentialedCors(
  response: Response,
  request: Request,
  allowedOrigins: readonly string[]
): Response {
  const allowOrigin = response.headers.get("Access-Control-Allow-Origin");
  if (!allowOrigin) {
    // Handlers that resolved no allowed origin set ACAO to "" — drop it, and
    // never leave a credentials grant without an origin grant.
    response.headers.delete("Access-Control-Allow-Origin");
    response.headers.delete("Access-Control-Allow-Credentials");
    return response;
  }
  if (allowOrigin === "*") return response;
  const requestOrigin = request.headers.get("Origin")?.trim().replace(/\/$/, "") ?? "";
  if (!requestOrigin || allowOrigin !== requestOrigin) return response;
  if (!allowedOrigins.includes(requestOrigin)) return response;
  response.headers.set("Access-Control-Allow-Credentials", "true");
  const vary = response.headers.get("Vary");
  if (!vary || !/(^|,)\s*origin\s*(,|$)/i.test(vary)) {
    response.headers.set("Vary", vary ? `${vary}, Origin` : "Origin");
  }
  return response;
}

/**
 * Replace any CORS grant on a (possibly upstream) response with the lane's
 * allowlist decision: an exact allowlisted Origin gets ACAO + credentials;
 * anything else (foreign origin, no origin) gets NO ACAO and NO credentials.
 * Never reflects an arbitrary Origin and never pairs credentials with `*`.
 */
export function withAllowlistedCors(
  response: Response,
  request: Request,
  allowedOrigins: readonly string[]
): Response {
  const out = new Response(response.body, response);
  out.headers.delete("Access-Control-Allow-Origin");
  out.headers.delete("Access-Control-Allow-Credentials");
  applyCorsHeaders(out, request, allowedOrigins, { credentials: true });
  out.headers.set("Vary", "Origin");
  return out;
}
