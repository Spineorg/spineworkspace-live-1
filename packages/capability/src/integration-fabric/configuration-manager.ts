import type { CapabilityRegistry } from "../registry";
import type { ResolutionBoundary } from "../resolver";
import type { ConnectionBindingHome } from "./binding-home";
import type {
  ApprovedEnvironment,
  ConnectionProposal,
  ConnectionProposalStatus,
  DiscoveredToolCandidate,
  ProposedDataMapping,
  ScopedReadAdapter,
} from "./contracts";

/**
 * Integration Fabric Configuration Manager.
 *
 * Built on top of the Capability Fabric resolver boundary model and the single
 * ConnectionBindingHome (D-02). Given a discovered unregistered tool:
 *
 *   1. Proposes the adapter, tenant & workspace, required scopes, and canonical
 *      data mapping.
 *   2. Reuses an existing authorized Spine-held connection (IF-1 Option A) when
 *      one is active, healthy, and covers the required scopes.
 *   3. Enforces governance boundaries: mutating/write tools, broader scopes,
 *      new consent, missing adapters (drafted as PRs per IF-3), or
 *      non-development activation ALWAYS require explicit approval.
 */
export class ConfigurationManager {
  private readonly adaptersByProvider = new Map<string, readonly ScopedReadAdapter[]>();

  constructor(
    private readonly registry: CapabilityRegistry,
    private readonly bindingHome: ConnectionBindingHome,
    adapters: readonly ScopedReadAdapter[] = []
  ) {
    for (const adapter of adapters) {
      const existing = this.adaptersByProvider.get(adapter.providerId) ?? [];
      this.adaptersByProvider.set(adapter.providerId, [...existing, adapter]);
    }
  }

  /**
   * Project the tenant's active single-home bindings into the One Access
   * `ResolutionBoundary` shape consumed by `packages/capability/src/resolver.ts`.
   */
  buildResolutionBoundary(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly environment: ApprovedEnvironment;
  }): ResolutionBoundary {
    const bindings = this.bindingHome.listBindings({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      environment: input.environment,
    });

    const projections = bindings.map((binding) =>
      Object.freeze({
        providerConfigKey: binding.providerId,
        connectionReference: binding.id,
        status: binding.status,
        host: binding.accountCustody === "host_held" ? binding.accountId : null,
        scopes: Object.freeze([...binding.grantedScopes]),
        capabilityIds: Object.freeze([]),
        updatedAt: binding.updatedAt,
      })
    );

    const confirmed = projections.filter((p) => p.status === "active");
    return Object.freeze({
      confirmedConnections: Object.freeze(confirmed),
      connectorProjections: Object.freeze(projections),
      hostCapabilities: Object.freeze([]),
      managedCapabilities: Object.freeze([]),
      spineCapabilities: Object.freeze(this.registry.listSemantic().map((c) => c.id)),
      activationState: Object.freeze({ resolutionPlane: "connection_registry" as const }),
    });
  }

  async proposeConnection(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly environment: ApprovedEnvironment;
    readonly candidate: DiscoveredToolCandidate;
    readonly now?: Date;
  }): Promise<ConnectionProposal> {
    const { tool } = input.candidate;
    const capabilityId =
      input.candidate.matchedCapabilityId ?? `${tool.domain}.${tool.operation}`;
    const approvalReasons: string[] = [];

    if (input.environment !== "development") {
      approvalReasons.push("non_development_activation_requires_approval");
    }
    if (!tool.readOnly) {
      approvalReasons.push("mutating_tool_requires_approval");
    }
    if (input.candidate.requiresNewCapability || !this.registry.getSemantic(capabilityId)) {
      approvalReasons.push("new_capability_requires_approval");
    }

    // Resolve an existing adapter supporting this provider + operation.
    const providerAdapters = this.adaptersByProvider.get(tool.providerId) ?? [];
    const adapter = providerAdapters.find((candidateAdapter) =>
      candidateAdapter.supportedOperations.includes(tool.operation)
    );

    // Check the single binding home for a compatible Spine-held authorized account (IF-1 Option A).
    const lookup = this.bindingHome.findCompatibleAuthorizedBinding({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      environment: input.environment,
      providerId: tool.providerId,
      requiredScopes: tool.requiredScopes,
      accountCustody: "spine_held",
    });

    const missingScopes = lookup.missingScopes;
    const hasCompatibleBinding = Boolean(lookup.binding && missingScopes.length === 0);

    if (!lookup.binding) {
      approvalReasons.push("new_provider_consent_requires_approval");
    } else if (missingScopes.length > 0) {
      approvalReasons.push("broader_scopes_require_approval");
    }

    const dataMapping: ProposedDataMapping = Object.freeze({
      entityType: tool.entityType.includes(".")
        ? tool.entityType.split(".").pop()!
        : tool.entityType,
      sourceIdField: "sourceId",
      revisionField: "sourceRevision",
      fieldMap: Object.freeze({ ...(tool.fieldMap ?? {}) }),
    });

    const adapterDraft = !adapter
      ? Object.freeze({
          providerId: tool.providerId,
          toolId: tool.toolId,
          capabilityId,
          deliveryTarget: "pull_request" as const,
          targetBranchPrefix: `feat/adapter-${tool.providerId}`,
          summary: `Draft read-only adapter for ${tool.providerId}/${tool.operation} (${tool.toolId}) mapped to ${capabilityId}.`,
        })
      : undefined;

    const governanceApprovalReasons = [...approvalReasons];
    if (!adapter) {
      approvalReasons.push("adapter_draft_requires_pr_review");
    }

    let status: ConnectionProposalStatus;
    if (!adapter && governanceApprovalReasons.length === 0) {
      status = "adapter_draft_required";
    } else if (approvalReasons.length > 0) {
      status = "approval_required";
    } else {
      status = "ready_for_proof";
    }

    return Object.freeze({
      proposalId: `prop_${crypto.randomUUID()}`,
      status,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      environment: input.environment,
      tool,
      capabilityId,
      adapterId: adapter ? adapter.adapterId : null,
      bindingId: hasCompatibleBinding && lookup.binding ? lookup.binding.id : null,
      reusedExistingBinding: hasCompatibleBinding,
      secondConsentRequired: !hasCompatibleBinding,
      requiredScopes: Object.freeze([...tool.requiredScopes]),
      missingScopes: Object.freeze([...missingScopes]),
      dataMapping,
      approvalRequired: status !== "ready_for_proof",
      approvalReasons: Object.freeze(approvalReasons),
      adapterDraft,
      proposedAt: (input.now ?? new Date()).toISOString(),
    });
  }
}
