/**
 * Capability registry and resolution.
 *
 * Capability Law: user intent resolves to semantic capabilities; provider
 * execution logic never lives in the Workbench. Resolution is the only place a
 * provider is chosen, and it chooses through a tenant-owned Connection — never
 * directly by provider name.
 */

import type {
  CapabilityIntent,
  Connection,
  EffectOperation,
  ResolvedCapability,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import { isWriteRiskClass } from "./risk-taxonomy";
import { failed, healthy, structuredError, type RuntimeResult } from "./runtime-result";

/** EffectOperations that mutate provider reality — everything except `read`. */
const WRITE_OPERATIONS: ReadonlySet<EffectOperation> = new Set<EffectOperation>([
  "create",
  "update",
  "delete",
  "send",
  "transition",
]);

/** Whether a tool capability is write-capable by its effect signature. */
export function isWriteCapableTool(tool: ToolCapability): boolean {
  return WRITE_OPERATIONS.has(tool.effectSignature.operation);
}

/**
 * Result of classifying a freshly discovered (or materially-changed) tool
 * capability at the federation boundary (09 §5 step 4 / §8 rule 3). A
 * write-capable capability is forced to `enabled = false` and flagged
 * `reviewRequired = true` until an explicit policy-review grant flips it; a
 * read-only capability keeps its discovered `enabled` value.
 */
export interface DiscoveryClassification {
  /** The (possibly default-denied) tool capability to register. */
  readonly tool: ToolCapability;
  /** True when the fabric forced this capability off pending policy review. */
  readonly reviewRequired: boolean;
  /** Human-readable reason, present only when `reviewRequired` is true. */
  readonly reason?: string;
}

/**
 * Enforce 09 §8 rule 3 default-deny at the DISCOVERY boundary. This does NOT
 * change the semantics of `registerTool` for already-reviewed tools; it is an
 * additive gate for newly discovered / materially-changed capabilities.
 *
 * A capability is treated as write-capable if its `effectSignature.operation`
 * is a write op (create/update/delete/send/transition) OR its `riskClass` is a
 * write class (anything above `read`). Such a capability is returned with
 * `enabled = false` and `reviewRequired = true`; read-only capabilities pass
 * through unchanged. Preserves the frozen invariant discovery != execution.
 */
export function classifyForDiscovery(tool: ToolCapability): DiscoveryClassification {
  const writeCapable = isWriteCapableTool(tool) || isWriteRiskClass(tool.riskClass);
  if (!writeCapable) {
    return { tool, reviewRequired: false };
  }
  if (!tool.enabled) {
    // Already disabled — nothing to force, but review is still required.
    return {
      tool,
      reviewRequired: true,
      reason: `Write-capable capability ${tool.id} requires policy review before exposure`,
    };
  }
  return {
    tool: { ...tool, enabled: false },
    reviewRequired: true,
    reason: `Write-capable capability ${tool.id} defaulted to disabled pending policy review (09 §8 rule 3)`,
  };
}

export interface ConnectionLookup {
  /** Connections the tenant/workspace actually owns, in preference order. */
  listConnections(query: {
    tenantId: string;
    workspaceId: string;
    connectionType?: string;
    provider?: string;
  }): Promise<readonly Connection[]>;
}

export class CapabilityRegistry {
  readonly #semantic = new Map<string, SemanticCapability>();
  readonly #tools = new Map<string, ToolCapability>();
  readonly #toolsByCapability = new Map<string, ToolCapability[]>();

  constructor(semantic: readonly SemanticCapability[] = [], tools: readonly ToolCapability[] = []) {
    for (const capability of semantic) this.registerSemantic(capability);
    for (const tool of tools) this.registerTool(tool);
  }

  registerSemantic(capability: SemanticCapability): void {
    if (this.#semantic.has(capability.id)) {
      throw new Error(`Duplicate semantic capability: ${capability.id}`);
    }
    this.#semantic.set(capability.id, capability);
  }

  registerTool(tool: ToolCapability): void {
    if (!this.#semantic.has(tool.capabilityId)) {
      throw new Error(
        `Tool capability ${tool.id} binds unknown semantic capability ${tool.capabilityId}`
      );
    }
    if (this.#tools.has(tool.id)) {
      throw new Error(`Duplicate tool capability: ${tool.id}`);
    }
    this.#tools.set(tool.id, tool);
    const bucket = this.#toolsByCapability.get(tool.capabilityId) ?? [];
    bucket.push(tool);
    this.#toolsByCapability.set(tool.capabilityId, bucket);
  }

  /**
   * Register a freshly discovered (or materially-changed) tool capability
   * through the 09 §8 rule 3 default-deny gate. Write-capable capabilities are
   * forced to `enabled = false` before registration and the caller is told
   * review is required. Read-only capabilities register unchanged. This is
   * additive: `registerTool` (used for already-reviewed tools) is untouched.
   */
  registerDiscoveredTool(tool: ToolCapability): DiscoveryClassification {
    const classification = classifyForDiscovery(tool);
    this.registerTool(classification.tool);
    return classification;
  }

  getSemantic(capabilityId: string): SemanticCapability | undefined {
    return this.#semantic.get(capabilityId);
  }

  getTool(toolCapabilityId: string): ToolCapability | undefined {
    return this.#tools.get(toolCapabilityId);
  }

  listSemantic(): readonly SemanticCapability[] {
    return [...this.#semantic.values()];
  }

  listTools(capabilityId?: string): readonly ToolCapability[] {
    if (capabilityId) return [...(this.#toolsByCapability.get(capabilityId) ?? [])];
    return [...this.#tools.values()];
  }
}

export type CapabilityResolutionFailure =
  | "unknown_capability"
  | "no_tool_capability"
  | "tool_capability_disabled"
  | "no_connection"
  | "connection_revoked"
  | "connection_unhealthy"
  | "insufficient_scopes";

export interface CapabilityResolver {
  resolve(
    intent: CapabilityIntent,
    scope: { tenantId: string; workspaceId: string }
  ): Promise<RuntimeResult<ResolvedCapability>>;
}

/**
 * The canonical resolver. Deterministic: given the same registry, connections
 * and intent it always yields the same binding.
 */
export class FabricCapabilityResolver implements CapabilityResolver {
  constructor(
    private readonly registry: CapabilityRegistry,
    private readonly connections: ConnectionLookup
  ) {}

  async resolve(
    intent: CapabilityIntent,
    scope: { tenantId: string; workspaceId: string }
  ): Promise<RuntimeResult<ResolvedCapability>> {
    const semanticCapability = this.registry.getSemantic(intent.capabilityId);
    if (!semanticCapability) {
      return resolutionFailure("unknown_capability", `Unknown capability ${intent.capabilityId}`);
    }

    const candidates = this.registry
      .listTools(intent.capabilityId)
      .filter((tool) =>
        intent.preferredProvider ? tool.provider === intent.preferredProvider : true
      );

    if (candidates.length === 0) {
      return resolutionFailure(
        "no_tool_capability",
        `No tool capability binds ${intent.capabilityId}`
      );
    }

    const enabled = candidates.filter((tool) => tool.enabled);
    if (enabled.length === 0) {
      return resolutionFailure(
        "tool_capability_disabled",
        `All tool capabilities for ${intent.capabilityId} are disabled`
      );
    }

    const available = await this.connections.listConnections({
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
    });

    let sawConnectionType = false;
    let sawRevoked = false;
    let sawUnhealthy = false;
    let sawScopeGap = false;

    // Stable order: lowest risk first, then highest version, then tool id.
    for (const tool of [...enabled].sort(compareToolPreference)) {
      for (const connection of available) {
        if (connection.connectionType !== tool.connectionType) continue;
        if (connection.provider !== tool.provider) continue;
        if (intent.connectionId && connection.id !== intent.connectionId) continue;
        sawConnectionType = true;

        // Binding-level revocation (09 §5 step 9 / §8 rule 9): a revoked
        // authorization stops resolution with a DISTINCT, testable failure
        // rather than being masked as a generic unhealthy connection. Checked
        // before the health gate so `revoked` never silently degrades.
        if (connection.status === "revoked") {
          sawRevoked = true;
          continue;
        }
        if (connection.status !== "healthy") {
          sawUnhealthy = true;
          continue;
        }
        if (!hasAllScopes(connection.grantedScopes, tool.scopes)) {
          sawScopeGap = true;
          continue;
        }

        return healthy<ResolvedCapability>({
          semanticCapability,
          toolCapability: tool,
          connectionId: connection.id,
          tenantId: scope.tenantId,
          workspaceId: scope.workspaceId,
        });
      }
    }

    if (sawScopeGap) {
      return resolutionFailure(
        "insufficient_scopes",
        `No connection grants the scopes required by ${intent.capabilityId}`
      );
    }
    if (sawRevoked) {
      return resolutionFailure(
        "connection_revoked",
        `The tenant connection backing ${intent.capabilityId} has been revoked`
      );
    }
    if (sawUnhealthy) {
      return resolutionFailure(
        "connection_unhealthy",
        `The tenant connection backing ${intent.capabilityId} is not healthy`
      );
    }
    if (sawConnectionType) {
      return resolutionFailure("no_connection", `No usable connection for ${intent.capabilityId}`);
    }
    return resolutionFailure(
      "no_connection",
      `The tenant owns no connection that can serve ${intent.capabilityId}`
    );
  }
}

const RISK_ORDER: Record<string, number> = {
  read: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function compareToolPreference(a: ToolCapability, b: ToolCapability): number {
  const risk = (RISK_ORDER[a.riskClass] ?? 9) - (RISK_ORDER[b.riskClass] ?? 9);
  if (risk !== 0) return risk;
  const version = numericVersion(b.version) - numericVersion(a.version);
  if (version !== 0) return version;
  return a.id.localeCompare(b.id);
}

function numericVersion(version: string): number {
  const parsed = Number.parseInt(version.replace(/^v/i, ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasAllScopes(granted: readonly string[], required: readonly string[]): boolean {
  const set = new Set(granted);
  return required.every((scope) => set.has(scope));
}

function resolutionFailure(
  code: CapabilityResolutionFailure,
  message: string
): RuntimeResult<ResolvedCapability> {
  return failed(structuredError(code, message, { retryable: false }));
}
