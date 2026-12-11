/**
 * MCP / connected-tool continuity affinity.
 *
 * Tenant connector and MCP pool registrations do not "die" on a hard TTL.
 * OAuth transaction KV entries may expire; the **binding** stays until revoked.
 * Context ranking **fades** when the user has not used a tool — it is rehydrated
 * on the next invoke (affinity → 1 again).
 */

export interface McpToolAffinityRecord {
  toolOrProviderKey: string;
  lastUsedAt: string;
  useCount: number;
}

export interface McpFadeOptions {
  /** Half-life for exponential decay in days (default 14). */
  halfLifeDays?: number;
  /** Floor — never treated as "gone" while connection status is not revoked. */
  minimumWeight?: number;
}

const DEFAULT_HALF_LIFE_DAYS = 14;
const DEFAULT_MIN_WEIGHT = 0.05;

/**
 * Context ranking weight in (minimumWeight, 1]. Does not revoke connectivity.
 */
export function computeMcpFadeWeight(
  lastUsedAt: string,
  nowMs: number = Date.now(),
  options?: McpFadeOptions
): number {
  const halfLifeDays = options?.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS;
  const floor = options?.minimumWeight ?? DEFAULT_MIN_WEIGHT;
  const parsed = Date.parse(lastUsedAt);
  if (!Number.isFinite(parsed)) return 1;
  const elapsed = nowMs - parsed;
  if (elapsed <= 0) return 1;
  const halfLifeMs = halfLifeDays * 86_400_000;
  const decay = Math.exp((-Math.LN2 * elapsed) / halfLifeMs);
  return Math.max(floor, decay);
}

/** Only explicit revoke/remove drops a binding — never idle time alone. */
export function mcpBindingAlive(connectionStatus: string): boolean {
  const s = connectionStatus.trim().toLowerCase();
  return s !== "revoked" && s !== "removed" && s !== "deleted";
}

export function rankToolsByAffinity<T extends { key: string; lastUsedAt: string }>(
  items: T[],
  nowMs?: number
): Array<T & { fadeWeight: number }> {
  return items
    .map((item) => ({
      ...item,
      fadeWeight: computeMcpFadeWeight(item.lastUsedAt, nowMs),
    }))
    .sort((a, b) => b.fadeWeight - a.fadeWeight);
}
