/**
 * CORS origin resolution — the single Gateway authority for allowed origins.
 *
 * Fail closed. An origin is admitted only when it is either explicitly
 * configured or a syntactically valid Workbench projection entry host. There is
 * no fallback to `allowedOrigins[0]`: a non-matching origin receives no
 * `Access-Control-Allow-Origin` header at all.
 *
 * Admitting an origin here is a transport decision only — it grants no tenant,
 * user or department authority.
 */

import { isProjectionEntryHostname } from "@spineworkspace/workbench-config";

export interface CorsEnv {
  ALLOWED_ORIGINS?: string;
}

/** Parse the configured allowlist into exact, normalized origins. */
export function configuredOrigins(raw?: string): Set<string> {
  const origins = new Set<string>();
  for (const entry of raw?.split(",") ?? []) {
    const candidate = entry.trim();
    if (!candidate) continue;
    // A wildcard entry is a policy statement, not an exact origin. Projection
    // hosts are admitted by grammar below, so wildcards are skipped here rather
    // than compared literally.
    if (candidate.includes("*")) continue;
    try {
      const url = new URL(candidate);
      if (url.username || url.password) continue;
      if (url.pathname !== "/" || url.search || url.hash) continue;
      origins.add(url.origin);
    } catch {
      // Malformed configuration is ignored; it must never widen the policy.
    }
  }
  return origins;
}

/**
 * Resolve the exact origin to echo back, or null when the origin is not allowed.
 *
 * Never returns a different origin than the one requested, so a credentialed
 * response can never be attributed to the wrong site.
 */
export function resolveAllowedOrigin(
  originValue: string | null | undefined,
  env: CorsEnv
): string | null {
  if (!originValue) return null;

  let origin: URL;
  try {
    origin = new URL(originValue);
  } catch {
    return null;
  }

  if (origin.username || origin.password) return null;
  if (origin.pathname !== "/" || origin.search || origin.hash) return null;

  if (configuredOrigins(env.ALLOWED_ORIGINS).has(origin.origin)) return origin.origin;

  if (origin.protocol === "https:" && isProjectionEntryHostname(origin.hostname)) {
    return origin.origin;
  }

  return null;
}

/**
 * Build credentialed CORS headers for a resolved origin.
 *
 * Returns `Vary: Origin` even when the origin is denied so caches never reuse a
 * response across origins.
 */
export function corsHeadersFor(allowedOrigin: string | null): Record<string, string> {
  if (!allowedOrigin) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

/** Apply credentialed CORS headers to an existing response, in place. */
export function applyCorsHeaders(response: Response, allowedOrigin: string | null): Response {
  for (const [name, value] of Object.entries(corsHeadersFor(allowedOrigin))) {
    response.headers.set(name, value);
  }
  return response;
}
