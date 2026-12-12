/**
 * Effective-consent evaluation.
 *
 * Consent is versioned and revocable. A recorded decision is effective only when
 * it is the newest decision for its client, is a grant, has not been revoked and
 * has not expired. An expiry that cannot be parsed is treated as expired: an
 * unreadable bound must not extend a grant.
 */

export interface ConsentRow {
  client_id: string | null;
  scopes_json: string | null;
  decision: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export function isConsentEffective(row: ConsentRow, now: Date = new Date()): boolean {
  if (row.decision !== "granted") return false;
  if (row.revoked_at) return false;
  if (row.expires_at) {
    const expires = Date.parse(row.expires_at);
    if (Number.isNaN(expires) || expires <= now.getTime()) return false;
  }
  return true;
}

function parseScopes(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Scopes the principal currently holds. `rows` must be newest first; only the
 * newest decision per client counts, so a later denial or revocation overrides
 * an earlier grant.
 */
export function effectiveConsentScopes(rows: ConsentRow[], now: Date = new Date()): Set<string> {
  const seen = new Set<string>();
  const scopes = new Set<string>();
  for (const row of rows) {
    const client = row.client_id ?? "";
    if (seen.has(client)) continue;
    seen.add(client);
    if (isConsentEffective(row, now)) {
      for (const scope of parseScopes(row.scopes_json)) scopes.add(scope);
    }
  }
  return scopes;
}
