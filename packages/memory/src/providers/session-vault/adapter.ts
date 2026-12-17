import type { EvidenceItem } from "@spineworkspace/context-contracts";
import type {
  ForgetRequest,
  MemoryProvider,
  MemoryRelation,
  ProviderHealth,
  RelateInput,
  RememberInput,
  RetrieveInput,
  SearchInput,
} from "../../provider";
import type { MemoryLevel, MemoryRecord } from "../../types";
import { INTERNAL_PLATFORM_TENANT_ID } from "@spineworkspace/types";
import type { SessionVaultBackend, SessionVaultHit, SessionVaultProvenance } from "./types";

export class SessionVaultError extends Error {
  constructor(
    public readonly code: "TENANT_REQUIRED" | "TENANT_SCOPE" | "READ_ONLY",
    message: string
  ) {
    super(`[${code}] ${message}`);
    this.name = "SessionVaultError";
  }
}

const READ_ONLY_MSG =
  "session-vault is a read-only historical store: writes, promotion, and " +
  "retention changes happen through governed pipelines, never this adapter.";

/**
 * SessionVaultAdapter — internal Platform-Owner-scoped L1–L3 provider.
 *
 * Serves historical dev/agent session evidence (episodic/interaction). It is
 * NOT a new memory plane: records resolve only under the internal platform
 * tenant, are normalized into MemoryRecord, and can never reach L5+ — the
 * §6 promotion pipeline is the sole bridge to governed/native memory.
 *
 * Hard rules enforced here:
 *  - tenantId is mandatory on every invocation.
 *  - tenantId must equal the internal platform tenant (default iw-platform).
 *    No customer tenant may ever read vault history.
 *  - remember/relate/forget always refuse — no write-capable surface exists.
 */
export class SessionVaultAdapter implements MemoryProvider {
  readonly id = "session-vault";
  readonly levels: readonly MemoryLevel[] = ["L1", "L2", "L3"];

  constructor(
    private readonly backend: SessionVaultBackend,
    private readonly allowedTenantId: string = INTERNAL_PLATFORM_TENANT_ID,
    private readonly now: () => string = () => new Date().toISOString()
  ) {}

  private assertTenant(tenantId: string | undefined): void {
    if (!tenantId) {
      throw new SessionVaultError("TENANT_REQUIRED", "tenantId is required on every vault call.");
    }
    if (tenantId !== this.allowedTenantId) {
      throw new SessionVaultError(
        "TENANT_SCOPE",
        `session-vault serves only the internal platform tenant; refused tenant "${tenantId}".`
      );
    }
  }

  /** Raw hit → canonical MemoryRecord (L3 episodic, historical). */
  toRecord(hit: SessionVaultHit): MemoryRecord {
    const ref = `session-vault://${hit.objectKey}#${hit.chunkId}`;
    const confidence =
      hit.distance === undefined ? undefined : Math.min(1, Math.max(0, 1 - hit.distance));
    return {
      id: `sv:${hit.objectKey}#${hit.chunkId}`,
      tenantId: this.allowedTenantId,
      level: "L3",
      kind: "episodic",
      content: hit.text,
      entityRefs: [],
      kpiRefs: [],
      evidenceRefs: [ref],
      confidence,
      sensitivity: "internal",
      temporal: hit.observedAt ? { validFrom: hit.observedAt } : undefined,
      source: "session-vault",
      generatedBy: hit.tool ?? "session-vault",
      episodeId: hit.sessionId,
      status: "active",
      createdAt: hit.observedAt ?? this.now(),
    };
  }

  /** Provider-namespaced provenance for callers that want the full payload. */
  provenance(hit: SessionVaultHit): SessionVaultProvenance {
    return {
      provider: "session-vault",
      objectKey: hit.objectKey,
      chunkId: hit.chunkId,
      tool: hit.tool,
      sessionId: hit.sessionId,
    };
  }

  /** Normalize a vault hit into the bundle's evidence vocabulary. */
  toEvidenceItem(hit: SessionVaultHit): EvidenceItem {
    return {
      evidenceId: `sv:${hit.objectKey}#${hit.chunkId}`,
      sourceRef: `session-vault://${hit.objectKey}#${hit.chunkId}`,
      observedAt: hit.observedAt ?? this.now(),
      // Vault history is always historical — never live/recent.
      freshness: "historical",
      // Conversation history is agent/user-supplied, never system_of_record.
      authority: "user_supplied",
      summary: hit.text.replace(/\s+/g, " ").slice(0, 200),
      redacted: false,
    };
  }

  async search(input: SearchInput): Promise<MemoryRecord[]> {
    this.assertTenant(input.tenantId);
    const hits = await this.backend.search({
      query: input.query,
      limit: input.limit,
    });
    return hits.map((h) => this.toRecord(h));
  }

  async retrieve(input: RetrieveInput): Promise<MemoryRecord[]> {
    this.assertTenant(input.tenantId);
    // Contextual retrieve: the vault has no business chain, so the envelope
    // fields become the query. No terms → legitimately empty (not degraded).
    const bc = input.businessContext;
    const terms = [
      bc?.type,
      bc?.entityId,
      bc?.objectiveId,
      bc?.kpiId,
      bc?.workId,
      bc?.processId,
      input.workId,
      ...(input.entityRefs ?? []),
      input.episodeId,
    ].filter((t): t is string => Boolean(t));
    if (terms.length === 0) return [];
    const hits = await this.backend.search({
      query: terms.join(" "),
      limit: input.limit,
    });
    return hits.map((h) => this.toRecord(h));
  }

  async remember(_input: RememberInput): Promise<{ ref: string; record: MemoryRecord }> {
    throw new SessionVaultError("READ_ONLY", READ_ONLY_MSG);
  }
  async relate(_input: RelateInput): Promise<MemoryRelation> {
    throw new SessionVaultError("READ_ONLY", READ_ONLY_MSG);
  }
  async forget(_input: ForgetRequest): Promise<void> {
    throw new SessionVaultError("READ_ONLY", READ_ONLY_MSG);
  }

  async health(): Promise<ProviderHealth> {
    const h = await this.backend.health();
    return {
      providerId: this.id,
      healthy: h.healthy,
      detail: h.detail,
      observedAt: this.now(),
    };
  }
}
