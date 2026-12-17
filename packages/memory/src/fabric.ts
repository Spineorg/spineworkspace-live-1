import type { MemoryProvider, ProviderHealth } from "./provider";
import type { RetrieveInput, SearchInput } from "./provider";
import type { MemoryRecord } from "./types";

export class FabricDegradedError extends Error {
  constructor(
    public readonly reasons: string[],
    message = "All memory providers unhealthy — degraded, not empty."
  ) {
    super(message);
    this.name = "FabricDegradedError";
  }
}

export interface FabricDecision {
  provider: MemoryProvider;
  reasons: string[];
}

/**
 * The Memory Fabric — routes level-scoped memory operations across provider
 * adapters (Cloudflare Agent Memory, Mem0, Zep, Graphiti, Letta, NativeSpine).
 *
 * Selection: level compatibility → health → declared priority. Callers never
 * know which provider is active; swapping providers changes no record meaning
 * because business context lives in the record, not the provider.
 *
 * Degraded ≠ empty: when every compatible provider is unhealthy, callers
 * receive FabricDegradedError with reasons — never a silent empty set that
 * reads as "no memory exists."
 */
export class MemoryFabric {
  readonly #providers: MemoryProvider[] = [];
  readonly #health: Map<string, ProviderHealth> = new Map();

  constructor(providers: MemoryProvider[]) {
    this.#providers = [...providers];
  }

  register(provider: MemoryProvider): void {
    this.#providers.push(provider);
  }

  /** Adapters that serve the requested level, healthiest/priority first. */
  async select(level: MemoryRecord["level"]): Promise<FabricDecision> {
    const compatible = this.#providers.filter((p) => p.levels.includes(level));
    if (compatible.length === 0) {
      throw new FabricDegradedError([`no registered provider serves level ${level}`]);
    }

    const reasons: string[] = [];
    const scored: Array<{ provider: MemoryProvider; healthy: boolean }> = [];
    for (const provider of compatible) {
      const health = await provider.health();
      this.#health.set(provider.id, health);
      scored.push({ provider, healthy: health.healthy });
      if (!health.healthy) reasons.push(`${provider.id}: ${health.detail ?? "unhealthy"}`);
    }

    const healthy = scored.filter((s) => s.healthy).map((s) => s.provider);
    if (healthy.length === 0) {
      throw new FabricDegradedError(reasons);
    }
    return { provider: healthy[0], reasons };
  }

  async health(): Promise<ProviderHealth[]> {
    const out: ProviderHealth[] = [];
    for (const p of this.#providers) out.push(await p.health());
    return out;
  }

  /** Contextual retrieve across providers serving the requested levels. */
  async retrieve(
    input: RetrieveInput
  ): Promise<{ records: MemoryRecord[]; source: "fabric" | "fabric_degraded"; reasons: string[] }> {
    const levels = input.levels ?? (["L1", "L2", "L3", "L4"] as const);
    const reasons: string[] = [];
    const records: MemoryRecord[] = [];
    let anySuccess = false;

    for (const level of levels) {
      try {
        const { provider } = await this.select(level);
        const part = await provider.retrieve({ ...input, levels: [level] });
        records.push(...part);
        anySuccess = true;
      } catch (e) {
        reasons.push(`L${level[1]}: ${(e as Error).message}`);
      }
    }

    if (!anySuccess && records.length === 0 && reasons.length > 0) {
      // All providers failed → degraded with reasons, never a silent empty set.
      return { records: [], source: "fabric_degraded", reasons };
    }
    return { records, source: "fabric", reasons };
  }

  async search(
    input: SearchInput
  ): Promise<{ records: MemoryRecord[]; source: "fabric" | "fabric_degraded"; reasons: string[] }> {
    const reasons: string[] = [];
    const records: MemoryRecord[] = [];
    let anySuccess = false;
    for (const p of this.#providers) {
      try {
        const part = await p.search(input);
        records.push(...part);
        anySuccess = true;
      } catch (e) {
        reasons.push(`${p.id}: ${(e as Error).message}`);
      }
    }
    if (!anySuccess && records.length === 0 && reasons.length > 0) {
      return { records: [], source: "fabric_degraded", reasons };
    }
    return { records, source: "fabric", reasons };
  }
}
