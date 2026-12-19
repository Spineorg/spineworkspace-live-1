import type { SemanticCapability } from "../contracts";
import type { CapabilityRegistry } from "../registry";
import type {
  ApprovedEnvironment,
  ApprovedEnvironmentToolSource,
  DiscoveredEnvironmentTool,
  DiscoveredToolCandidate,
  DiscoveryScanResult,
} from "./contracts";

/**
 * Integration Fabric Discovery Scanner.
 *
 * Scans approved environments, host capabilities, registered MCP servers, and
 * provider APIs for tools Spine has not yet registered, identifies what each
 * tool can do, and matches it to an existing SemanticCapability before
 * proposing anything new.
 *
 * Invariant (ADR-2026-12-19-01 §5): An agent can discover a tool; it can NEVER
 * grant itself permission to use it. Every scan output carries
 * `discoveryIsNotEligibility: true` and `permissionGranted: false`.
 */
export class DiscoveryScanner {
  constructor(
    private readonly registry: CapabilityRegistry,
    private readonly approvedEnvironments: ReadonlySet<ApprovedEnvironment> = new Set([
      "development",
    ])
  ) {}

  async scanEnvironment(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly source: ApprovedEnvironmentToolSource;
    readonly now?: Date;
  }): Promise<DiscoveryScanResult> {
    if (!this.approvedEnvironments.has(input.source.environment)) {
      return Object.freeze({
        ok: false,
        reason: "environment_not_approved",
        detail: `Environment "${input.source.environment}" is not approved for autonomous discovery.`,
        discoveryIsNotEligibility: true,
        permissionGranted: false,
      });
    }

    let discoveredTools: readonly DiscoveredEnvironmentTool[];
    try {
      discoveredTools = await input.source.listTools();
    } catch (err) {
      return Object.freeze({
        ok: false,
        reason: "source_scan_failed",
        detail: err instanceof Error ? err.message : String(err),
        discoveryIsNotEligibility: true,
        permissionGranted: false,
      });
    }

    const semantics = this.registry.listSemantic();
    const candidates: DiscoveredToolCandidate[] = [];
    const skippedRegisteredToolIds: string[] = [];

    for (const tool of discoveredTools) {
      if (tool.environment !== input.source.environment) {
        continue;
      }
      if (this.registry.getTool(tool.toolId)) {
        skippedRegisteredToolIds.push(tool.toolId);
        continue;
      }

      const matched = matchExistingCapability(tool, semantics);
      candidates.push(
        Object.freeze({
          tool: Object.freeze({
            ...tool,
            requiredScopes: Object.freeze([...tool.requiredScopes]),
            fieldMap: tool.fieldMap ? Object.freeze({ ...tool.fieldMap }) : undefined,
          }),
          matchedCapabilityId: matched ? matched.id : null,
          requiresNewCapability: matched === null,
          discoveryIsNotEligibility: true,
          permissionGranted: false,
        })
      );
    }

    return Object.freeze({
      ok: true,
      scanId: `scan_${crypto.randomUUID()}`,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      environment: input.source.environment,
      sourceId: input.source.sourceId,
      scannedAt: (input.now ?? new Date()).toISOString(),
      discoveryIsNotEligibility: true,
      permissionGranted: false,
      candidates: Object.freeze(candidates),
      skippedRegisteredToolIds: Object.freeze(skippedRegisteredToolIds),
    });
  }
}

/**
 * Match a discovered tool to an existing SemanticCapability before proposing
 * anything new. Matches by canonical `<domain>.<operation>` id first, then by
 * `<domain>` + read/write operation semantics.
 */
function matchExistingCapability(
  tool: DiscoveredEnvironmentTool,
  semantics: readonly SemanticCapability[]
): SemanticCapability | null {
  const normalizedDomain = tool.domain.trim().toLowerCase();
  const normalizedOp = tool.operation.trim().toLowerCase();
  const expectedId = `${normalizedDomain}.${normalizedOp}`;

  const exact = semantics.find((cap) => cap.id.toLowerCase() === expectedId);
  if (exact) return exact;

  const entityShort = tool.entityType.includes(".")
    ? tool.entityType.split(".").pop()!.toLowerCase()
    : tool.entityType.toLowerCase();
  const opVerb = normalizedOp.includes(".")
    ? normalizedOp.split(".").pop()!.toLowerCase()
    : normalizedOp;

  const byEntityAndVerb = semantics.find((cap) => {
    if (cap.domain.toLowerCase() !== normalizedDomain) return false;
    const capLower = cap.id.toLowerCase();
    return capLower.includes(entityShort) && capLower.endsWith(`.${opVerb}`);
  });
  return byEntityAndVerb ?? null;
}
