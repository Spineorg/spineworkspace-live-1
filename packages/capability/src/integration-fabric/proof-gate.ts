import { contentHash } from "../canonical-json";
import type { ConnectionBindingHome } from "./binding-home";
import type {
  ConnectionProposal,
  HostEntityReadResult,
  ProofEvidence,
  ProvenEntityRecord,
  ScopedReadAdapter,
  ScopedReadResult,
} from "./contracts";

export interface ProvenEntityStore {
  storeProvenEntity(entity: ProvenEntityRecord): ProvenEntityRecord;
  getEntityForHost(input: {
    readonly tenantId: string;
    readonly hostId: string;
    readonly entityId: string;
  }): HostEntityReadResult;
}

/**
 * Revocation-gated canonical read store for proven Fabric records (IF-2 Option A).
 *
 * Every read via `get_entity_detail` re-verifies the entity's `sourceBindingId`
 * against the Single Binding Home (D-02) before returning the stored record.
 * When the binding is revoked, stored-copy reads fail closed immediately.
 */
export class InMemoryProvenEntityStore implements ProvenEntityStore {
  private readonly entities = new Map<string, ProvenEntityRecord>();

  constructor(private readonly bindingHome: ConnectionBindingHome) {}

  storeProvenEntity(entity: ProvenEntityRecord): ProvenEntityRecord {
    const key = `${entity.tenantId}::${entity.entityId}`;
    const frozen: ProvenEntityRecord = Object.freeze({
      ...entity,
      data: Object.freeze({ ...entity.data }),
    });
    this.entities.set(key, frozen);
    return frozen;
  }

  getEntityForHost(input: {
    readonly tenantId: string;
    readonly hostId: string;
    readonly entityId: string;
  }): HostEntityReadResult {
    const key = `${input.tenantId}::${input.entityId}`;
    const entity = this.entities.get(key);
    if (!entity) {
      // Never disclose whether another tenant holds an entity with this ID.
      return Object.freeze({
        ok: false,
        hostId: input.hostId,
        publicTool: "get_entity_detail",
        reason: "entity_not_found",
        detail: `Entity "${input.entityId}" not found for tenant "${input.tenantId}".`,
      });
    }

    const access = this.bindingHome.checkBindingUsable({
      bindingId: entity.sourceBindingId,
      tenantId: input.tenantId,
    });
    if (!access.usable) {
      return Object.freeze({
        ok: false,
        hostId: input.hostId,
        publicTool: "get_entity_detail",
        reason: access.reason === "ok" ? "binding_unhealthy" : access.reason,
        detail: `Access denied for entity "${input.entityId}": source binding "${entity.sourceBindingId}" is ${access.reason}.`,
      });
    }

    return Object.freeze({
      ok: true,
      hostId: input.hostId,
      publicTool: "get_entity_detail",
      entity,
    });
  }
}

export type ProofExecutionResult =
  | {
      readonly ok: true;
      readonly evidence: ProofEvidence;
      readonly entity: ProvenEntityRecord;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "proposal_not_ready_for_proof"
        | "adapter_not_found"
        | "binding_not_usable"
        | "scoped_read_failed"
        | "source_verification_failed";
      readonly detail: string;
      readonly attempts: number;
    };

export interface ProofGateOptions {
  readonly maxRetries?: number;
}

/**
 * Integration Fabric Proof Gate (ADR-2026-12-19-01 §4).
 *
 * Proves a connection BEFORE publishing it to the tenant MCP pool:
 *   1. Verifies the proposal is ready and the single-home binding is usable.
 *   2. Executes one scoped read with bounded retry for transient failures.
 *   3. Computes a deterministic SHA-256 payload digest and verifies the result
 *      against the source system.
 *   4. Records immutable ProofEvidence and stores the proven entity with its
 *      `sourceId`, `sourceRevision`, and `sourceBindingId`.
 */
export class ProofGate {
  private readonly adaptersById = new Map<string, ScopedReadAdapter>();
  private readonly evidenceLog: ProofEvidence[] = [];
  private readonly maxRetries: number;

  constructor(
    private readonly bindingHome: ConnectionBindingHome,
    private readonly entityStore: ProvenEntityStore,
    adapters: readonly ScopedReadAdapter[] = [],
    options: ProofGateOptions = {}
  ) {
    for (const adapter of adapters) {
      this.adaptersById.set(adapter.adapterId, adapter);
    }
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
  }

  listEvidence(tenantId: string): readonly ProofEvidence[] {
    return Object.freeze(this.evidenceLog.filter((item) => item.tenantId === tenantId));
  }

  async runProof(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly proposal: ConnectionProposal;
    readonly targetRecordId: string;
    readonly entityId: string;
    readonly now?: Date;
  }): Promise<ProofExecutionResult> {
    const { proposal } = input;
    if (
      proposal.status !== "ready_for_proof" ||
      proposal.approvalRequired ||
      !proposal.bindingId ||
      !proposal.adapterId
    ) {
      return Object.freeze({
        ok: false,
        reason: "proposal_not_ready_for_proof",
        detail: `Proposal "${proposal.proposalId}" has status "${proposal.status}" and cannot enter ProofGate without approval.`,
        attempts: 0,
      });
    }

    if (proposal.tenantId !== input.tenantId || proposal.workspaceId !== input.workspaceId) {
      return Object.freeze({
        ok: false,
        reason: "proposal_not_ready_for_proof",
        detail: "Proposal tenant/workspace scope does not match execution scope.",
        attempts: 0,
      });
    }

    const adapter = this.adaptersById.get(proposal.adapterId);
    if (!adapter) {
      return Object.freeze({
        ok: false,
        reason: "adapter_not_found",
        detail: `Adapter "${proposal.adapterId}" is not registered.`,
        attempts: 0,
      });
    }

    const access = this.bindingHome.checkBindingUsable({
      bindingId: proposal.bindingId,
      tenantId: input.tenantId,
    });
    if (!access.usable || !access.binding) {
      return Object.freeze({
        ok: false,
        reason: "binding_not_usable",
        detail: `Binding "${proposal.bindingId}" is not usable (${access.reason}).`,
        attempts: 0,
      });
    }

    let readResult: ScopedReadResult | null = null;
    let attempts = 0;
    let lastError: unknown;

    while (attempts <= this.maxRetries) {
      attempts += 1;
      try {
        readResult = await adapter.executeScopedRead({
          binding: access.binding,
          tool: proposal.tool,
          targetRecordId: input.targetRecordId,
        });
        break;
      } catch (err) {
        lastError = err;
        const retryable = Boolean(
          err && typeof err === "object" && (err as { retryable?: boolean }).retryable === true
        );
        if (!retryable || attempts > this.maxRetries) {
          return Object.freeze({
            ok: false,
            reason: "scoped_read_failed",
            detail: err instanceof Error ? err.message : String(err),
            attempts,
          });
        }
      }
    }

    if (!readResult) {
      return Object.freeze({
        ok: false,
        reason: "scoped_read_failed",
        detail: lastError instanceof Error ? lastError.message : "Scoped read returned no result",
        attempts,
      });
    }

    const payloadDigest = await contentHash(readResult.payload);
    const verification = await adapter.verifySourceRecord({
      binding: access.binding,
      sourceId: readResult.sourceId,
      sourceRevision: readResult.sourceRevision,
      payloadDigest,
    });

    if (!verification.matches) {
      return Object.freeze({
        ok: false,
        reason: "source_verification_failed",
        detail:
          verification.reason ??
          `Source verification failed for ${readResult.sourceId}@${readResult.sourceRevision}.`,
        attempts,
      });
    }

    // Re-check binding right before recording proof & storing entity (TOCTOU guard).
    const postAccess = this.bindingHome.checkBindingUsable({
      bindingId: proposal.bindingId,
      tenantId: input.tenantId,
    });
    if (!postAccess.usable) {
      return Object.freeze({
        ok: false,
        reason: "binding_not_usable",
        detail: `Binding "${proposal.bindingId}" became unusable during proof (${postAccess.reason}).`,
        attempts,
      });
    }

    const validatedAt = (input.now ?? new Date()).toISOString();
    const proofId = `proof_${crypto.randomUUID()}`;

    const evidence: ProofEvidence = Object.freeze({
      proofId,
      proposalId: proposal.proposalId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      environment: proposal.environment,
      bindingId: proposal.bindingId,
      adapterId: proposal.adapterId,
      capabilityId: proposal.capabilityId,
      toolId: proposal.tool.toolId,
      sourceId: readResult.sourceId,
      sourceRevision: readResult.sourceRevision,
      payloadDigest,
      attempts,
      sourceVerified: true,
      validatedAt,
    });
    this.evidenceLog.push(evidence);

    const mappedData = mapCanonicalPayload(readResult.payload, proposal.dataMapping.fieldMap);
    const entity = this.entityStore.storeProvenEntity({
      entityId: input.entityId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      entityType: proposal.dataMapping.entityType,
      name: readResult.name,
      status: readResult.status,
      sourceId: readResult.sourceId,
      sourceRevision: readResult.sourceRevision,
      sourceBindingId: proposal.bindingId,
      proofId,
      data: mappedData,
      storedAt: validatedAt,
    });

    return Object.freeze({
      ok: true,
      evidence,
      entity,
    });
  }
}

function mapCanonicalPayload(
  payload: Readonly<Record<string, unknown>>,
  fieldMap: Readonly<Record<string, string>>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  for (const [canonicalField, sourceField] of Object.entries(fieldMap)) {
    if (sourceField in payload) {
      out[canonicalField] = payload[sourceField];
    }
  }
  return out;
}
