/**
 * The Capability Fabric runtime.
 *
 * One entry point for the chain the platform is built around:
 *
 *   Intent → Capability Resolver → Binding Authority → Governance → Approval
 *
 * Everything after this (Hermes, provider, reconciliation, promotion) consumes
 * the immutable artefacts produced here.
 */

import type { ExecutionBindingAuthority } from "./binding-authority";
import { bindingAuthorityFromConnection } from "./binding-authority";
import type {
  ActorContext,
  CapabilityIntent,
  Connection,
  ExecutionContext,
  ResolvedCapability,
  SemanticCapability,
} from "./contracts";
import type { EvidenceReference, ExecutionPlan, ExpectedEffectDraft } from "./execution-plan";
import { createExecutionPlan } from "./execution-plan";
import type { GovernanceDecision, PolicySnapshot } from "./governance";
import { evaluate } from "./governance";
import type { ConnectionLookup } from "./registry";
import {
  PERMISSIVE_AUTH,
  resolveCapability,
  type AuthorizationChecker,
  type CapabilitySourceProvider,
  type ResolutionBoundary,
  type ResolvedCapabilityEnvelope,
} from "./resolver";
import { failed, healthy, structuredError, type RuntimeResult } from "./runtime-result";
import {
  IWNativeCapabilitySourceProvider,
  type CapabilityMetadataLookup,
} from "./source-providers";

export interface PolicySource {
  snapshotFor(tenantId: string, workspaceId: string): Promise<PolicySnapshot>;
}

export interface CapabilityFabricResolutionOptions {
  readonly providers: readonly CapabilitySourceProvider[];
  readonly authorizationChecker: AuthorizationChecker;
}

export interface PreparedAction {
  /** Complete canonical resolution, including source/provenance and binding authority. */
  readonly resolution: ResolvedCapabilityEnvelope;
  /** Backward-compatible direct access to the provider-free resolved capability. */
  readonly resolved: ResolvedCapability;
  /** Neutral non-secret binding authority passed to Governance. */
  readonly binding: ExecutionBindingAuthority;
  /** Present only for managed/IW-native operational connections; never synthesized for host bindings. */
  readonly connection?: Connection;
  readonly plan: ExecutionPlan;
  readonly decision: GovernanceDecision;
}

export interface PrepareActionInput {
  readonly intent: CapabilityIntent;
  readonly actor: ActorContext;
  readonly context: ExecutionContext;
  readonly expectedEffects: readonly ExpectedEffectDraft[];
  readonly evidenceContext?: readonly EvidenceReference[];
  readonly idempotencyKey?: string;
  readonly now?: Date;
  /** One Access boundary facet; when present it bounds route eligibility. */
  readonly boundary?: ResolutionBoundary;
}

/**
 * A contextual, human-readable description of one capability in current work.
 * Provider backing is provenance only; the Workbench never selects it.
 */
export interface CapabilitySurfaceItem {
  readonly capabilityId: string;
  readonly name: string;
  readonly description: string;
  readonly toolCapabilityId?: string;
  readonly providerBacking?: string;
  readonly connectionId?: string;
  readonly connectionHealth?: string;
  readonly policyState: "available" | "approval_required" | "blocked" | "unavailable";
  readonly reason?: string;
  readonly riskClass?: string;
  readonly reversibility?: string;
}

export class CapabilityFabric {
  private readonly providers: readonly CapabilitySourceProvider[];
  private readonly authorizationChecker: AuthorizationChecker;

  constructor(
    readonly registry: CapabilityMetadataLookup,
    private readonly connections: ConnectionLookup,
    private readonly policies: PolicySource,
    resolution?: CapabilityFabricResolutionOptions
  ) {
    if (resolution) {
      this.providers = resolution.providers;
      this.authorizationChecker = resolution.authorizationChecker;
      return;
    }

    // Compatibility for existing package-level callers while production
    // composition migrates. It still uses the ONE canonical resolver; every
    // supplied operational connection is treated as an IW-native source. The
    // Governance service supplies explicit managed/native classification.
    this.providers = [
      new IWNativeCapabilitySourceProvider(registry, connections, () => "iw-native"),
    ];
    this.authorizationChecker = PERMISSIVE_AUTH;
  }

  /** Resolve once, freeze a plan, then obtain the single Governance decision. */
  async prepareAction(input: PrepareActionInput): Promise<RuntimeResult<PreparedAction>> {
    const { actor, context, intent } = input;

    const resolution = await resolveCapability(
      { providers: this.providers, authorizationChecker: this.authorizationChecker },
      {
        tenantId: actor.tenantId,
        workspaceId: actor.workspaceId,
        actor,
        intent,
        context: {
          correlationId: context.correlationId,
          origin: context.origin,
        },
        boundary: input.boundary,
      }
    );

    if (resolution.resolved === false) {
      return failed(
        structuredError(resolution.reason, resolution.detail ?? "Capability resolution failed", {
          retryable: false,
          detail: resolution.source ? { source: resolution.source } : undefined,
        })
      );
    }

    let binding = resolution.authority.binding;
    let connection: Connection | undefined;

    // Operational connections are re-read by exact id as a TOCTOU guard. This
    // verifies the chosen binding still exists; it does NOT select another
    // provider/connection after the canonical resolver has chosen one.
    if (binding.kind === "operational_connection") {
      connection = (
        await this.connections.listConnections({
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
        })
      ).find((candidate) => candidate.id === resolution.resolved.connectionId);

      if (!connection) {
        return failed(
          structuredError("connection_unavailable", "Resolved connection is no longer available")
        );
      }

      if (connection.status !== "healthy") {
        return failed(
          structuredError("connection_unhealthy", `Resolved connection is ${connection.status}`, {
            retryable: connection.status === "degraded" || connection.status === "unavailable",
            detail: { status: connection.status },
          })
        );
      }

      binding = bindingAuthorityFromConnection(connection);
    }

    const plan = await createExecutionPlan({
      resolved: resolution.resolved,
      actor,
      context,
      normalizedInput: intent.input,
      expectedEffects: input.expectedEffects,
      evidenceContext: input.evidenceContext,
      idempotencyKey: input.idempotencyKey,
      createdAt: input.now?.toISOString(),
    });

    const policy = await this.policies.snapshotFor(actor.tenantId, actor.workspaceId);
    const decision = await evaluate({
      actor,
      resolved: resolution.resolved,
      binding,
      plan,
      policy,
      context,
      now: input.now,
    });

    return healthy<PreparedAction>({
      resolution,
      resolved: resolution.resolved,
      binding,
      connection,
      plan,
      decision,
    });
  }

  /**
   * Describe the contextual action surface through the same canonical resolver
   * used for execution preparation. There is no second provider-selection loop.
   *
   * The metadata source may be synchronous (CapabilityRegistry) or asynchronous
   * (Integration Management / Neon). When a metadata source has no catalog-wide
   * listSemantic method, the action surface derives semantic ids from its durable
   * tool catalog and resolves each provider-neutral semantic definition by id.
   */
  async describeAvailableActions(
    actor: ActorContext,
    options: { capabilityIds?: readonly string[]; boundary?: ResolutionBoundary } = {}
  ): Promise<readonly CapabilitySurfaceItem[]> {
    const policy = await this.policies.snapshotFor(actor.tenantId, actor.workspaceId);
    const wanted = await listSurfaceSemantics(this.registry, options.capabilityIds);
    const surface: CapabilitySurfaceItem[] = [];

    for (const semantic of wanted) {
      if (policy.blockedCapabilityIds.includes(semantic.id)) {
        surface.push({
          capabilityId: semantic.id,
          name: semantic.name,
          description: semantic.description,
          policyState: "blocked",
          reason: "capability_blocked_by_policy",
        });
        continue;
      }

      const resolution = await resolveCapability(
        { providers: this.providers, authorizationChecker: this.authorizationChecker },
        {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          actor,
          intent: { capabilityId: semantic.id, input: {} },
          context: {
            correlationId: `surface:${actor.actorId}:${semantic.id}`,
            origin: "workbench",
          },
          boundary: options.boundary,
        }
      );

      if (resolution.resolved === false) {
        surface.push({
          capabilityId: semantic.id,
          name: semantic.name,
          description: semantic.description,
          policyState: resolution.reason === "authorization_denied" ? "blocked" : "unavailable",
          reason: resolution.reason === "no_capability_found" ? "no_connection" : resolution.reason,
        });
        continue;
      }

      const tool = resolution.resolved.toolCapability;
      const binding = resolution.authority.binding;
      const mutating = tool.riskClass !== "read";
      const granted = new Set(binding.grantedScopes);
      const hasScopes = tool.scopes.every((scope) => granted.has(scope));
      const healthyBinding =
        binding.kind === "spine_native"
          ? true
          : binding.kind === "operational_connection"
            ? binding.status === "healthy"
            : binding.authorizationStatus === "active" && binding.health === "healthy";

      let policyState: CapabilitySurfaceItem["policyState"];
      let reason: string | undefined;
      if (!healthyBinding) {
        policyState = "unavailable";
        reason = "binding_unavailable";
      } else if (!hasScopes) {
        policyState = "blocked";
        reason = "insufficient_connection_scopes";
      } else if (mutating) {
        policyState = "approval_required";
        reason = "mutation_requires_approval";
      } else {
        policyState = "available";
      }

      surface.push({
        capabilityId: semantic.id,
        name: semantic.name,
        description: semantic.description,
        toolCapabilityId: tool.id,
        providerBacking: resolution.provider,
        connectionId: binding.id,
        connectionHealth:
          binding.kind === "spine_native"
            ? binding.plane
            : binding.kind === "operational_connection"
              ? binding.status
              : binding.health,
        policyState,
        reason,
        riskClass: tool.riskClass,
        reversibility: tool.reversibility,
      });
    }

    return surface.sort((a, b) => a.capabilityId.localeCompare(b.capabilityId));
  }
}

async function listSurfaceSemantics(
  metadata: CapabilityMetadataLookup,
  requestedIds?: readonly string[]
): Promise<readonly SemanticCapability[]> {
  if (requestedIds) {
    const semantics = await Promise.all(
      [...new Set(requestedIds)].map((capabilityId) => metadata.getSemantic(capabilityId))
    );
    return semantics.filter((value): value is SemanticCapability => Boolean(value));
  }

  const withCatalog = metadata as CapabilityMetadataLookup & {
    listSemantic?: () => readonly SemanticCapability[] | Promise<readonly SemanticCapability[]>;
  };
  if (typeof withCatalog.listSemantic === "function") {
    return await withCatalog.listSemantic();
  }

  const tools = await metadata.listTools();
  const capabilityIds = [...new Set(tools.map((tool) => tool.capabilityId))];
  const semantics = await Promise.all(
    capabilityIds.map((capabilityId) => metadata.getSemantic(capabilityId))
  );
  return semantics.filter((value): value is SemanticCapability => Boolean(value));
}

/** Static policy source. Real deployments read the snapshot from Governance. */
export class StaticPolicySource implements PolicySource {
  constructor(private readonly snapshot: PolicySnapshot) {}
  async snapshotFor(): Promise<PolicySnapshot> {
    return this.snapshot;
  }
}

/** Connection lookup backed by an in-memory list. Used in tests and fixtures. */
export class StaticConnectionLookup implements ConnectionLookup {
  constructor(private readonly connections: readonly Connection[]) {}

  async listConnections(query: {
    tenantId: string;
    workspaceId: string;
    connectionType?: string;
    provider?: string;
  }): Promise<readonly Connection[]> {
    return this.connections.filter(
      (connection) =>
        connection.tenantId === query.tenantId &&
        connection.workspaceId === query.workspaceId &&
        (!query.connectionType || connection.connectionType === query.connectionType) &&
        (!query.provider || connection.provider === query.provider)
    );
  }
}
