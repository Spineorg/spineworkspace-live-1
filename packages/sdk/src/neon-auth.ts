/**
 * Browser-safe adapter for the approved Neon client's `token()` method.
 * Sign-in, session cookies, renewal and sign-out remain owned by Neon.
 */
export interface NeonAccessTokenOptions {
  /** Call `authClient.token()` (or `client.auth.token()`), not getSession(). */
  token: () => Promise<unknown>;
  /**
   * Optional current signed-in user's id. An absent id means signed out or
   * unresolved. Rechecking it discards a token acquired during an account change.
   * This is a client-side race guard; the Gateway still verifies all authority.
   */
  getExpectedPrincipalId?: () => string | null | undefined;
}

/**
 * Request a fresh per-user JWT for each SDK operation. A failed or expired
 * response returns null, so the transport denies the operation before dispatch.
 * No credentials are cached and no command is retried.
 *
 * Decoding here only checks format, expiry and an optional UI account binding.
 * It does not verify the signature or grant access. The Gateway owns signature,
 * issuer, audience, current membership and resource authorization checks.
 */
export function createNeonAccessTokenProvider(
  options: NeonAccessTokenOptions
): () => Promise<string | null> {
  return async () => {
    try {
      const principal = options.getExpectedPrincipalId?.();
      if (options.getExpectedPrincipalId && !principal?.trim()) return null;

      const response = await options.token();
      if (options.getExpectedPrincipalId && options.getExpectedPrincipalId() !== principal) {
        return null;
      }
      if (!isRecord(response) || response.error != null || !isRecord(response.data)) return null;
      const token = response.data.token;
      if (typeof token !== "string") return null;
      const claims = readJwtClaims(token);
      if (!claims || (principal !== undefined && principal !== null && claims.sub !== principal)) {
        return null;
      }
      return token;
    } catch {
      // Provider errors can contain sensitive response details. Expose only an
      // unavailable credential and let the SDK's existing 401 state handle it.
      return null;
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readJwtClaims(token: string): Record<string, unknown> | null {
  if (token.length > 64 * 1024) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  const header: unknown = decodeJson(parts[0]);
  const claims: unknown = decodeJson(parts[1]);
  if (!isRecord(header) || typeof header.alg !== "string" || !header.alg.trim() || header.alg === "none") {
    return null;
  }
  if (!isRecord(claims) || typeof claims.sub !== "string" || !claims.sub.trim()) return null;
  const now = Date.now() / 1000;
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= now) return null;
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || !Number.isFinite(claims.nbf) || claims.nbf > now)) {
    return null;
  }
  return claims;
}

function decodeJson(segment: string): unknown {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
