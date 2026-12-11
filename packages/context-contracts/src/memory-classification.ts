/**
 * Memory classification contract.
 *
 * Memory is classified by KIND, never by the service that produced or stores it.
 * One user's memory, one organization's memory and one agent's memory must read
 * the same way in every connected environment, so nothing here names a service,
 * a store or a transport. `origin` is provenance only: nothing may route, filter
 * or authorize on it.
 *
 * Access is decided by class + scope + classification. A role never grants
 * access to memory it would not otherwise be scoped to.
 */

export const MEMORY_CLASSES = ["user", "organizational", "agentic"] as const;
export type MemoryClass = (typeof MEMORY_CLASSES)[number];

export const MEMORY_SENSITIVITIES = ["public", "internal", "confidential", "restricted"] as const;
export type MemorySensitivity = (typeof MEMORY_SENSITIVITIES)[number];

/**
 * Whose memory this is.
 *  - user:           one person, across every connected environment
 *  - organizational: one tenant, shared across that tenant
 *  - agentic:        one agent identity inside one tenant (what the agent learned or did)
 */
export type MemoryScope =
  | { class: "user"; tenantId: string; principalId: string }
  | { class: "organizational"; tenantId: string }
  | { class: "agentic"; tenantId: string; agentId: string };

export interface MemoryClassification {
  scope: MemoryScope;
  /** Controlled slug within the class, e.g. "preference", "decision", "commitment", "lesson". */
  category: string;
  sensitivity: MemorySensitivity;
  /** Provenance only. Never a routing or authorization input. */
  origin?: string;
}

/** The only identity fields memory access may read. */
export interface MemoryReader {
  tenantId: string;
  principalId: string;
  agentId?: string;
}

export interface MemoryReadPolicy {
  /** Highest sensitivity the caller may read. Defaults to "confidential"; "restricted" is opt-in. */
  ceiling?: MemorySensitivity;
}

const SENSITIVITY_RANK: Record<MemorySensitivity, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

export function memoryScopeMatches(scope: MemoryScope, reader: MemoryReader): boolean {
  if (scope.tenantId !== reader.tenantId) return false;
  switch (scope.class) {
    case "user":
      return scope.principalId === reader.principalId;
    case "organizational":
      return true;
    case "agentic":
      return reader.agentId !== undefined && scope.agentId === reader.agentId;
  }
}

export function canReadMemory(
  classification: MemoryClassification,
  reader: MemoryReader,
  policy: MemoryReadPolicy = {},
): boolean {
  const ceiling = policy.ceiling ?? "confidential";
  if (SENSITIVITY_RANK[classification.sensitivity] > SENSITIVITY_RANK[ceiling]) return false;
  return memoryScopeMatches(classification.scope, reader);
}

/**
 * Drops every memory-classified item the reader may not read. Items without a
 * classification are system-of-record evidence, not memory, and pass through:
 * anything that comes from a memory store MUST carry a classification.
 */
export function filterReadableMemory<T extends { memory?: MemoryClassification }>(
  items: readonly T[],
  reader: MemoryReader,
  policy?: MemoryReadPolicy,
): T[] {
  return items.filter((item) => !item.memory || canReadMemory(item.memory, reader, policy));
}

export function memoryClassesUsed(items: readonly { memory?: MemoryClassification }[]): MemoryClass[] {
  const used = new Set<MemoryClass>();
  for (const item of items) if (item.memory) used.add(item.memory.scope.class);
  return MEMORY_CLASSES.filter((c) => used.has(c));
}
