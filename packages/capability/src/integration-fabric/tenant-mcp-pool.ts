import { findForbiddenRuntimeFields } from "../mcp-runtime-binding";
import type { ConnectionBindingHome } from "./binding-home";
import type { ProofEvidence, PublishedPoolCapability } from "./contracts";

export interface PoolRouteResolution {
  readonly eligible: boolean;
  readonly tenantId: string;
  readonly capabilityId: string;
  readonly publicReadTool?: "get_entity_detail";
  readonly connectionBindingId?: string;
  readonly proofId?: string;
  readonly reason:
    | "eligible"
    | "capability_not_published"
    | "binding_missing"
    | "cross_tenant_denied"
    | "binding_revoked"
    | "binding_expired"
    | "binding_unhealthy";
}

export interface TenantMcpPoolSnapshot {
  readonly tenantId: string;
  readonly publicToolContractCount: 29;
  readonly capabilities: readonly PublishedPoolCapability[];
}

export interface TenantMcpPoolRuntime {
  readonly tenantId: string;
  publishCapability(input: {
    readonly evidence: ProofEvidence;
    readonly providerId: string;
    readonly now?: Date;
  }): PublishedPoolCapability;
  listPublishedCapabilities(): readonly PublishedPoolCapability[];
  resolveCapabilityRoute(capabilityId: string): PoolRouteResolution;
  checkHealth(capabilityId: string): {
    readonly healthy: boolean;
    readonly reason: string;
  };
  snapshot(): TenantMcpPoolSnapshot;
}

/**
 * Tenant-scoped MCP Pool runtime (core implementation shared by local Dev
 * fixtures and the Cloudflare Durable Object `TenantMcpPool`).
 *
 * Stores ONLY non-secret capability publication records referencing a
 * SingleHomeConnectionBinding + ProofEvidence, preserves the exact 29-tool
 * public Spine Network MCP contract (`get_entity_detail`, IF-2 Option A), and
 * consults the Single Binding Home on every route/health check so revocation
 * stops access immediately.
 */
export class InMemoryTenantMcpPool implements TenantMcpPoolRuntime {
  private readonly published = new Map<string, PublishedPoolCapability>();

  constructor(
    readonly tenantId: string,
    private readonly bindingHome: ConnectionBindingHome
  ) {}

  publishCapability(input: {
    readonly evidence: ProofEvidence;
    readonly providerId: string;
    readonly now?: Date;
  }): PublishedPoolCapability {
    const { evidence } = input;
    if (evidence.tenantId !== this.tenantId) {
      throw new Error(
        `Cross-tenant publication refused: evidence for "${evidence.tenantId}" cannot publish into pool "${this.tenantId}".`
      );
    }
    if (!evidence.sourceVerified) {
      throw new Error(`Unverified proof "${evidence.proofId}" cannot be published.`);
    }

    const access = this.bindingHome.checkBindingUsable({
      bindingId: evidence.bindingId,
      tenantId: this.tenantId,
    });
    if (!access.usable || !access.binding) {
      throw new Error(
        `Cannot publish capability "${evidence.capabilityId}": binding "${evidence.bindingId}" is ${access.reason}.`
      );
    }

    const entry: PublishedPoolCapability = Object.freeze({
      capabilityId: evidence.capabilityId,
      toolId: evidence.toolId,
      providerId: input.providerId,
      adapterId: evidence.adapterId,
      connectionBindingId: evidence.bindingId,
      proofId: evidence.proofId,
      publicReadTool: "get_entity_detail",
      publicToolContractCount: 29,
      health: access.binding.health,
      publishedAt: (input.now ?? new Date()).toISOString(),
    });

    const forbidden = findForbiddenRuntimeFields(entry);
    if (forbidden.length > 0) {
      throw new Error(
        `TenantMcpPool refuses credential/secret fields in publication record: ${forbidden.join(", ")}`
      );
    }

    this.published.set(entry.capabilityId, entry);
    return entry;
  }

  listPublishedCapabilities(): readonly PublishedPoolCapability[] {
    return Object.freeze([...this.published.values()]);
  }

  resolveCapabilityRoute(capabilityId: string): PoolRouteResolution {
    const entry = this.published.get(capabilityId);
    if (!entry) {
      return Object.freeze({
        eligible: false,
        tenantId: this.tenantId,
        capabilityId,
        reason: "capability_not_published",
      });
    }

    const access = this.bindingHome.checkBindingUsable({
      bindingId: entry.connectionBindingId,
      tenantId: this.tenantId,
    });
    if (!access.usable) {
      return Object.freeze({
        eligible: false,
        tenantId: this.tenantId,
        capabilityId,
        connectionBindingId: entry.connectionBindingId,
        proofId: entry.proofId,
        reason: access.reason === "ok" ? "binding_unhealthy" : access.reason,
      });
    }

    return Object.freeze({
      eligible: true,
      tenantId: this.tenantId,
      capabilityId,
      publicReadTool: entry.publicReadTool,
      connectionBindingId: entry.connectionBindingId,
      proofId: entry.proofId,
      reason: "eligible",
    });
  }

  checkHealth(capabilityId: string): { readonly healthy: boolean; readonly reason: string } {
    const route = this.resolveCapabilityRoute(capabilityId);
    return Object.freeze({
      healthy: route.eligible,
      reason: route.reason,
    });
  }

  snapshot(): TenantMcpPoolSnapshot {
    return Object.freeze({
      tenantId: this.tenantId,
      publicToolContractCount: 29,
      capabilities: this.listPublishedCapabilities(),
    });
  }
}
