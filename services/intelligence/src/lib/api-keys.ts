/**
 * External API authentication for organizations consuming the platform.
 *
 * The tenant header is self-asserted, so on its own it lets any client read any
 * organization's data. An API key binds a credential to exactly one tenant; when
 * one is presented it becomes authoritative and the claimed tenant must match.
 */

export interface ApiKeyRecord {
  tenantId: string;
  label?: string;
}

export type ApiKeyDecision =
  | { ok: true; tenantId: string; source: "api-key" | "claimed-tenant" }
  | { ok: false; status: 400 | 401 | 403; error: string };

export function isFlagEnabled(value: string | undefined | null): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Accepts either `{ "<key>": "<tenantId>" }` or
 * `{ "<key>": { "tenantId": "...", "label": "..." } }`.
 * Malformed input yields no keys, which fails closed when a key is required.
 */
export function parseApiKeys(raw: string | undefined | null): Map<string, ApiKeyRecord> {
  const keys = new Map<string, ApiKeyRecord>();
  if (!raw) return keys;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return keys;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return keys;

  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!key) continue;
    if (typeof value === "string") {
      if (value) keys.set(key, { tenantId: value });
      continue;
    }
    if (value && typeof value === "object") {
      const { tenantId, label } = value as { tenantId?: unknown; label?: unknown };
      if (typeof tenantId === "string" && tenantId) {
        keys.set(key, {
          tenantId,
          label: typeof label === "string" ? label : undefined,
        });
      }
    }
  }
  return keys;
}

export function authorizeTenantRequest({
  requireKey,
  keys,
  presentedKey,
  claimedTenant,
}: {
  requireKey: boolean;
  keys: Map<string, ApiKeyRecord>;
  presentedKey?: string | null;
  claimedTenant?: string | null;
}): ApiKeyDecision {
  const claimed = claimedTenant?.trim() || null;

  if (presentedKey) {
    const record = keys.get(presentedKey);
    if (!record) {
      return { ok: false, status: 401, error: "Invalid API key" };
    }
    if (claimed && claimed !== record.tenantId) {
      return {
        ok: false,
        status: 403,
        error: "API key does not authorize the claimed tenant",
      };
    }
    return { ok: true, tenantId: record.tenantId, source: "api-key" };
  }

  if (requireKey) {
    if (keys.size === 0) {
      return {
        ok: false,
        status: 401,
        error: "API key authentication is required but no keys are configured",
      };
    }
    return { ok: false, status: 401, error: "API key required" };
  }

  // No credential presented and none required: preserve first-party behaviour and
  // let the route decide whether a tenant is needed.
  return { ok: true, tenantId: claimed ?? "", source: "claimed-tenant" };
}
