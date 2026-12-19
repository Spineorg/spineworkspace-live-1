import type { ConnectionBindingHome } from "./binding-home";
import type { ConfigurationManager } from "./configuration-manager";
import type {
  ConnectionProposal,
  FabricHostSession,
  HostEntityReadResult,
  ProofEvidence,
  ProvenEntityRecord,
  PublishedPoolCapability,
} from "./contracts";
import type { DiscoveryScanner } from "./discovery-scanner";
import type { ProofGate, ProvenEntityStore } from "./proof-gate";
import type { TenantMcpPoolRuntime } from "./tenant-mcp-pool";

export interface IntegrationFabricDeps {
  readonly scanner: DiscoveryScanner;
  readonly configManager: ConfigurationManager;
  readonly proofGate: ProofGate;
  readonly bindingHome: ConnectionBindingHome;
  readonly entityStore: ProvenEntityStore;
  readonly getPool: (tenantId: string) => TenantMcpPoolRuntime;
}

export type ProveAndPublishResult =
  | {
      readonly ok: true;
      readonly evidence: ProofEvidence;
      readonly entity: ProvenEntityRecord;
      readonly published: PublishedPoolCapability;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly detail: string;
    };

/**
 * Integration Fabric orchestrator (ADR-2026-12-19-01).
 *
 * Connects the Discovery Scanner, Configuration Manager, Proof Gate,
 * TenantMcpPool, and revocation-gated host entity read surface (`get_entity_detail`)
 * over the Single Binding Home (D-02).
 */
export class IntegrationFabric {
  readonly scanner: DiscoveryScanner;
  readonly configManager: ConfigurationManager;
  readonly proofGate: ProofGate;
  readonly bindingHome: ConnectionBindingHome;
  readonly entityStore: ProvenEntityStore;
  private readonly getPool: (tenantId: string) => TenantMcpPoolRuntime;

  constructor(deps: IntegrationFabricDeps) {
    this.scanner = deps.scanner;
    this.configManager = deps.configManager;
    this.proofGate = deps.proofGate;
    this.bindingHome = deps.bindingHome;
    this.entityStore = deps.entityStore;
    this.getPool = deps.getPool;
  }

  async proveAndPublish(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly proposal: ConnectionProposal;
    readonly targetRecordId: string;
    readonly entityId: string;
    readonly now?: Date;
  }): Promise<ProveAndPublishResult> {
    const proof = await this.proofGate.runProof(input);
    if (!proof.ok) {
      return Object.freeze({
        ok: false,
        reason: proof.reason,
        detail: proof.detail,
      });
    }

    const pool = this.getPool(input.tenantId);
    const published = pool.publishCapability({
      evidence: proof.evidence,
      providerId: input.proposal.tool.providerId,
      now: input.now,
    });

    return Object.freeze({
      ok: true,
      evidence: proof.evidence,
      entity: proof.entity,
      published,
    });
  }

  /**
   * Serve a proven entity read to an already-connected host through the
   * existing `get_entity_detail` public tool (IF-2 Option A). Always re-checks
   * the Single Binding Home so revoking the binding fails every host call, even
   * when a host still displays the tool in its cached tool list.
   */
  readEntityForHost(input: {
    readonly host: FabricHostSession;
    readonly entityId: string;
  }): HostEntityReadResult {
    return this.entityStore.getEntityForHost({
      tenantId: input.host.tenantId,
      hostId: input.host.hostId,
      entityId: input.entityId,
    });
  }
}
