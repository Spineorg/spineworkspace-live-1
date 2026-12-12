/**
 * Persist MCP tool use for continuity ranking (fade, not die).
 * KV entries are written **without** expirationTtl so idle tools fade in rank
 * but remain reconnectable without re-registration.
 */

export interface StoredMcpAffinity {
  lastUsedAt: string;
  useCount: number;
}

export async function recordMcpToolAffinity(
  kv: KVNamespace | undefined,
  tenantId: string,
  userId: string,
  toolOrProviderKey: string
): Promise<void> {
  if (!kv) return;
  const key = `affinity:${tenantId}:${userId}:${toolOrProviderKey}`;
  const prior = (await kv.get(key, "json")) as StoredMcpAffinity | null;
  const next: StoredMcpAffinity = {
    lastUsedAt: new Date().toISOString(),
    useCount: (prior?.useCount ?? 0) + 1,
  };
  await kv.put(key, JSON.stringify(next));
}
