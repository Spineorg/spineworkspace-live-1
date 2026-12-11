import {
  bindingAuthorityFromConnection,
  bindingAuthorityFromHostBinding,
  bindingAuthorityFromSpineNative,
} from "./binding-authority";
import { PERSONAL_HUBSPOT_UPDATE_TOOL } from "./personal-hubspot-grant";
import type {
  ActorContext,
  CapabilityRouteDescriptor,
  CapabilityTransport,
  Connection,
  ConnectionBinding,
  SemanticCapability,
  ToolCapability,
} from "./contracts";
import type { ConnectionLookup } from "./registry";
import type {
  AuthorizationChecker,
  CapabilitySource,
  CapabilitySourceProvider,
  ResolveCapabilityInput,
  SourceDiscovery,
  SourceDiscoveryResult,
} from "./resolver";

export type MaybePromise<T> = T | Promise<T>;

/**
 * Storage-neutral metadata port. In-memory CapabilityRegistry satisfies this
 * synchronously; durable Neon-backed implementations may satisfy it
 * asynchronously without changing source-provider semantics.
 */
export interface CapabilityMetadataLookup {
  getSemantic(capabilityId: string): MaybePromise<SemanticCapability | undefined>;
  listTools(capabilityId?: string): MaybePromise<readonly ToolCapability[]>;
}

/** Authoritative lookup for federated host bindings. */
export interface ConnectionBindingLookup {
  listBindings(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId?: string;
  }): Promise<readonly ConnectionBinding[]>;
}

/** Authoritative lookup for the per-binding routes discovered from a host. */
export interface CapabilityRouteLookup {
  listRoutes(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId: string;
  }): Promise<readonly CapabilityRouteDescriptor[]>;
}

/**
 * Transitional custody classifier for legacy Connection records. Durable
 * ToolCapability.sourceKind overrides this whenever present.
 */
export type ConnectionSourceClassifier = (
  connection: Connection
) => Extract<CapabilitySource, "managed" | "iw-native"> | null;

/**
 * Production authorization at the source-resolution boundary.
 *
 * Availability/health is deliberately NOT authorization. Operational connection
 * health is checked by CapabilityFabric after the resolver selects an exact
 * binding. Host authorization state is checked here because host denial is
 * terminal and must never fall through to managed/native execution.
 */
export const BINDING_AUTHORIZATION: AuthorizationChecker = {
  async check(actor: ActorContext, discovery: SourceDiscovery, input: ResolveCapabilityInput) {
    if (
      actor.tenantId !== input.tenantId ||
      actor.workspaceId !== input.workspaceId ||
      discovery.bindingAuthority.tenantId !== input.tenantId ||
      discovery.bindingAuthority.workspaceId !== input.workspaceId
    ) {
      return { authorized: false, reason: "binding_scope_mismatch" };
    }

    if (discovery.bindingAuthority.kind === "host_binding") {
      if (discovery.bindingAuthority.authorizationStatus !== "active") {
        return {
          authorized: false,
          reason: `host_authorization_${discovery.bindingAuthority.authorizationStatus}`,
        };
      }
      if (
        discovery.bindingAuthority.expiresAt &&
        Date.parse(discovery.bindingAuthority.expiresAt) <= Date.now()
      ) {
        return { authorized: false, reason: "host_authorization_expired" };
      }
    }

    const requiredScopes = discovery.toolCapability.scopes;
    const granted = new Set(discovery.bindingAuthority.grantedScopes);
    if (!requiredScopes.every((scope) => granted.has(scope))) {
      return { authorized: false, reason: "insufficient_connection_scopes" };
    }

    if (discovery.source === "host") {
      const allowedRoles = discovery.authorization?.allowedRoles ?? [];
      if (allowedRoles.length > 0 && !actor.roles.some((role) => allowedRoles.includes(role))) {
        return { authorized: false, reason: "host_role_not_allowed" };
      }
    }

    return {
      authorized: true,
      grantedScopes: discovery.bindingAuthority.grantedScopes,
    };
  },
};

/** Host-federated discovery from ConnectionBinding + route metadata. */
export class HostCapabilitySourceProvider implements CapabilitySourceProvider {
  readonly source = "host" as const;
  readonly priority = 1;

  constructor(
    private readonly metadata: CapabilityMetadataLookup,
    private readonly bindings: ConnectionBindingLookup,
    private readonly routes: CapabilityRouteLookup
  ) {}

  async discover(input: ResolveCapabilityInput): Promise<SourceDiscoveryResult> {
    const semanticCapability = await this.metadata.getSemantic(input.intent.capabilityId);
    if (!semanticCapability) return { discoveries: [], capabilityFound: false };

    const [bindings, routes, allTools] = await Promise.all([
      this.bindings.listBindings({
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        capabilityId: input.intent.capabilityId,
      }),
      this.routes.listRoutes({
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        capabilityId: input.intent.capabilityId,
      }),
      this.metadata.listTools(input.intent.capabilityId),
    ]);

    const tools = allTools.filter(
      (tool) => tool.enabled && (!tool.sourceKind || tool.sourceKind === "host")
    );
    const discoveries: SourceDiscovery[] = [];

    for (const binding of bindings) {
      // Operational health determines whether this host route is discoverable.
      // AuthorizationStatus is deliberately preserved so revoked/expired host
      // authority reaches BINDING_AUTHORIZATION and becomes terminal.
      if (!bindingIsDiscoverable(binding, input)) continue;

      const bindingRoutes = routes.filter(
        (route) =>
          route.capabilityId === input.intent.capabilityId &&
          route.connectionBindingId === binding.id
      );

      for (const route of bindingRoutes) {
        const tool = selectHostTool(tools, binding, route);
        if (!tool) continue;

        discoveries.push({
          source: this.source,
          provider: binding.provider,
          semanticCapability,
          toolCapability: tool,
          connectionId: binding.id,
          connectionRef: binding.id,
          scopes: binding.grantedScopes,
          bindingAuthority: bindingAuthorityFromHostBinding(binding),
          authorization: {
            allowedRoles: route.allowedRoles,
            policyRefs: binding.policyRefs,
          },
          transport: route.transport,
          handlerRef: `${route.routeId}:${route.toolOrActionName}`,
        });
      }
    }

    return {
      discoveries: stableDiscoveries(discoveries),
      capabilityFound: true,
    };
  }
}

/** Managed integration-provider discovery (Pipedream/Composio/etc. by composition). */
export class ManagedCapabilitySourceProvider implements CapabilitySourceProvider {
  readonly source = "managed" as const;
  readonly priority = 2;

  constructor(
    private readonly metadata: CapabilityMetadataLookup,
    private readonly connections: ConnectionLookup,
    private readonly classify: ConnectionSourceClassifier
  ) {}

  async discover(input: ResolveCapabilityInput): Promise<SourceDiscoveryResult> {
    return discoverOperationalConnections(
      this.source,
      this.metadata,
      this.connections,
      this.classify,
      input,
      "host_api"
    );
  }
}

/** IW-owned native adapter discovery. */
export class IWNativeCapabilitySourceProvider implements CapabilitySourceProvider {
  readonly source = "iw-native" as const;
  readonly priority = 3;

  constructor(
    private readonly metadata: CapabilityMetadataLookup,
    private readonly connections: ConnectionLookup,
    private readonly classify: ConnectionSourceClassifier
  ) {}

  async discover(input: ResolveCapabilityInput): Promise<SourceDiscoveryResult> {
    return discoverOperationalConnections(
      this.source,
      this.metadata,
      this.connections,
      this.classify,
      input,
      "native_oauth"
    );
  }
}

/**
 * What a Spine-native read plane hands back for one capability: a stable
 * route reference Governance can stamp, plus the scopes the tenant's plane
 * grants for this read. There is no connection id — the plane IS the
 * authority.
 */
export interface SpineReadDescriptor {
  readonly handlerRef: string;
  readonly grantedScopes: readonly string[];
}

export interface SpineCanonicalLookup {
  resolveRead(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId: string;
    input: Record<string, unknown>;
  }): MaybePromise<SpineReadDescriptor | null>;
}

export interface SpineCacheReadDescriptor extends SpineReadDescriptor {
  /** When the cached read was materialized (ISO-8601). */
  readonly asOf: string;
  /** Whether the entry covers the requested scope completely. */
  readonly complete: boolean;
}

export interface SpineCacheLookup {
  resolveRead(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId: string;
    input: Record<string, unknown>;
  }): MaybePromise<SpineCacheReadDescriptor | null>;
}

/** Freshness/completeness gate for cache-plane reads. */
export interface SpineCachePolicy {
  /** Maximum age in ms a cache entry may have; stale entries never resolve. */
  readonly maxStalenessMs: number;
  /** Partial coverage never satisfies a read unless explicitly allowed. */
  readonly allowPartial?: boolean;
}

/**
 * Spine-canonical read plane. Serves `riskClass: "read"` tools with
 * `sourceKind: "spine-canonical"` when the tenant's canonical Spine answers —
 * current truth, second only to a confirmed host-native route.
 */
export class SpineCanonicalSourceProvider implements CapabilitySourceProvider {
  readonly source = "spine-canonical" as const;
  readonly priority = 2;

  constructor(
    private readonly metadata: CapabilityMetadataLookup,
    private readonly reads: SpineCanonicalLookup
  ) {}

  async discover(input: ResolveCapabilityInput): Promise<SourceDiscoveryResult> {
    return discoverSpinePlane(
      this.source,
      "canonical",
      this.metadata,
      input,
      () => this.reads.resolveRead(spineReadQuery(input))
    );
  }
}

/**
 * Spine-cache read plane. Last resort before terminal states: a materialized
 * projection answers only while it is fresh (per call requirement or provider
 * policy) and covers the requested scope.
 */
export class SpineCacheSourceProvider implements CapabilitySourceProvider {
  readonly source = "spine-cache" as const;
  readonly priority = 5;

  constructor(
    private readonly metadata: CapabilityMetadataLookup,
    private readonly reads: SpineCacheLookup,
    private readonly policy: SpineCachePolicy
  ) {}

  async discover(input: ResolveCapabilityInput): Promise<SourceDiscoveryResult> {
    let materializedAt: string | undefined;
    return discoverSpinePlane(
      this.source,
      "cache",
      this.metadata,
      input,
      async () => {
        const descriptor = await this.reads.resolveRead(spineReadQuery(input));
        if (!descriptor) return null;

        const budget = input.requirements?.maxStalenessMs ?? this.policy.maxStalenessMs;
        const asOfMs = Date.parse(descriptor.asOf);
        const fresh = Number.isFinite(asOfMs) && Date.now() - asOfMs <= budget;
        const usable = descriptor.complete || this.policy.allowPartial === true;
        // Cache exists but policy forbids it — no discovery, no fabrication.
        if (!fresh || !usable) return null;

        materializedAt = descriptor.asOf;
        return descriptor;
      },
      () => materializedAt
    );
  }
}

/**
 * Registry-driven canonical-read lookup: the durable ToolCapability catalog is
 * the declaration of which semantic reads the tenant's canonical Spine plane
 * serves. There is no external connection to prove — the tenant's own data
 * plane is the authority and per-record/domain access is enforced inside the
 * canonical reader, not at resolution.
 *
 * Answers only when an enabled `sourceKind: "spine-canonical"` read tool is
 * registered for the capability; grants the union of the bound tools' scopes
 * so BINDING_AUTHORIZATION never narrows a declared canonical read.
 */
export class RegistrySpineCanonicalLookup implements SpineCanonicalLookup {
  constructor(private readonly metadata: CapabilityMetadataLookup) {}

  async resolveRead(query: {
    tenantId: string;
    workspaceId: string;
    capabilityId: string;
  }): Promise<SpineReadDescriptor | null> {
    const tools = (await this.metadata.listTools(query.capabilityId)).filter(
      (tool) =>
        tool.enabled && tool.riskClass === "read" && tool.sourceKind === "spine-canonical"
    );
    if (tools.length === 0) return null;
    return {
      handlerRef: `spine:canonical:${query.capabilityId}`,
      grantedScopes: Object.freeze([...new Set(tools.flatMap((tool) => tool.scopes))]),
    };
  }
}

function spineReadQuery(input: ResolveCapabilityInput) {
  return {
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    capabilityId: input.intent.capabilityId,
    input: input.intent.input,
  };
}

async function discoverSpinePlane(
  source: Extract<CapabilitySource, "spine-canonical" | "spine-cache">,
  plane: "canonical" | "cache",
  metadata: CapabilityMetadataLookup,
  input: ResolveCapabilityInput,
  loadDescriptor: () => MaybePromise<SpineReadDescriptor | null>,
  asOf?: () => string | undefined
): Promise<SourceDiscoveryResult> {
  const [semanticCapability, allTools] = await Promise.all([
    metadata.getSemantic(input.intent.capabilityId),
    metadata.listTools(input.intent.capabilityId),
  ]);
  if (!semanticCapability) return { discoveries: [], capabilityFound: false };

  if (input.intent.preferredProvider && input.intent.preferredProvider !== "spine") {
    return { discoveries: [], capabilityFound: true };
  }

  // Spine planes serve reads only: a mutating tool can never ride a data
  // plane, so writes structurally fall through to execution lanes.
  const tools = allTools.filter(
    (tool) => tool.enabled && tool.riskClass === "read" && tool.sourceKind === source
  );
  if (tools.length === 0) return { discoveries: [], capabilityFound: true };

  const descriptor = await loadDescriptor();
  if (!descriptor) return { discoveries: [], capabilityFound: true };

  const authority = bindingAuthorityFromSpineNative({
    id: `spine:${plane}:${input.tenantId}:${input.workspaceId}`,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    grantedScopes: descriptor.grantedScopes,
    plane,
    asOf: asOf?.(),
  });

  return {
    discoveries: stableDiscoveries(
      tools.map((tool) => ({
        source,
        provider: "spine",
        semanticCapability,
        toolCapability: tool,
        connectionId: authority.id,
        scopes: descriptor.grantedScopes,
        bindingAuthority: authority,
        transport: tool.transport ?? "local",
        handlerRef: descriptor.handlerRef,
      }))
    ),
    capabilityFound: true,
  };
}

async function discoverOperationalConnections(
  source: Extract<CapabilitySource, "managed" | "iw-native">,
  metadata: CapabilityMetadataLookup,
  connections: ConnectionLookup,
  classify: ConnectionSourceClassifier,
  input: ResolveCapabilityInput,
  defaultTransport: CapabilityTransport
): Promise<SourceDiscoveryResult> {
  const [semanticCapability, allTools, available] = await Promise.all([
    metadata.getSemantic(input.intent.capabilityId),
    metadata.listTools(input.intent.capabilityId),
    connections.listConnections({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
    }),
  ]);
  if (!semanticCapability) return { discoveries: [], capabilityFound: false };

  const tools = allTools.filter((tool) => tool.enabled);
  const discoveries: SourceDiscovery[] = [];

  for (const connection of available) {
    if (input.intent.connectionId && connection.id !== input.intent.connectionId) continue;
    if (input.intent.preferredProvider && connection.provider !== input.intent.preferredProvider) {
      continue;
    }

    const legacySource = classify(connection);

    for (const tool of tools) {
      // Durable tool custody is authoritative. The legacy classifier exists only
      // for static catalogue entries that predate sourceKind persistence.
      const toolSource = tool.sourceKind ?? legacySource;
      if (toolSource !== source) continue;
      if (tool.provider !== connection.provider) continue;
      if (tool.connectionType !== connection.connectionType) continue;
      if (tool.id === PERSONAL_HUBSPOT_UPDATE_TOOL && connection.ownerActorId &&
          (connection.ownerActorId !== input.actor.actorId || input.intent.connectionId !== connection.id)) continue;

      discoveries.push({
        source,
        provider: connection.provider,
        semanticCapability,
        toolCapability: tool,
        connectionId: connection.id,
        scopes: connection.grantedScopes,
        bindingAuthority: bindingAuthorityFromConnection(connection),
        transport: tool.transport ?? defaultTransport,
        handlerRef: `tool:${tool.id}`,
      });
    }
  }

  return {
    discoveries: stableDiscoveries(discoveries),
    capabilityFound: true,
  };
}

function bindingIsDiscoverable(binding: ConnectionBinding, input: ResolveCapabilityInput): boolean {
  if (binding.tenantId !== input.tenantId || binding.workspaceId !== input.workspaceId)
    return false;
  if (binding.health !== "healthy") return false;
  if (input.intent.connectionId && binding.id !== input.intent.connectionId) return false;
  if (input.intent.preferredProvider && binding.provider !== input.intent.preferredProvider) {
    return false;
  }
  return true;
}

function selectHostTool(
  tools: readonly ToolCapability[],
  binding: ConnectionBinding,
  route: CapabilityRouteDescriptor
): ToolCapability | undefined {
  return tools.find((tool) => {
    if (binding.provider && tool.provider !== binding.provider) return false;
    if (tool.transport && tool.transport !== route.transport) return false;
    return tool.id === route.toolOrActionName || tool.operation === route.toolOrActionName;
  });
}

function stableDiscoveries(discoveries: SourceDiscovery[]): SourceDiscovery[] {
  return discoveries.sort((a, b) => {
    const tool = a.toolCapability.id.localeCompare(b.toolCapability.id);
    if (tool !== 0) return tool;
    return a.connectionId.localeCompare(b.connectionId);
  });
}
