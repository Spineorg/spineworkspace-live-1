/**
 * Runtime Wiring Boundary
 *
 * This module is deliberately pure. It models the control transition between
 * configuration and an executable connected capability route:
 *
 *   Configuration -> CompiledRuntimeWiring -> ResolvedRuntimeBindings
 *                 -> ActivatedRuntimeManifest -> Routing
 *
 * It does not discover providers, call Nango, or execute work. The provider
 * registry is passed in as a set of already-known integration lifecycle
 * records, and routing can only return a binding that activation materialized.
 *
 * The current persisted configuration surface is intentionally narrow:
 * `tenant_spine_config.connected_connectors` can restrict the deployment
 * bootstrap profile. A future Configuration Manager can supply a full
 * RuntimeWiringConfiguration to `compileRuntimeWiring` without changing the
 * activation or routing boundary below.
 */

export type RuntimeWiringSource = "bootstrap" | "tenant_spine_config";

/**
 * Adapter families a configured route may belong to.
 *
 * - `nango`   — platform-owned provider connection, executable through Nango.
 * - `managed` — host-owned connection projected via host-report. The route is
 *               connectivity evidence (account, scope, health observed through
 *               the host plane) and is deliberately NOT Nango-executable; the
 *               execution path fails closed on it.
 */
export type RuntimeAdapter = "nango" | "managed";

export interface RuntimeBindingConfiguration {
  /** Stable, server-owned contract identifier. */
  capabilityId: string;
  /** The isolated adapter family that owns provider-native execution. */
  adapter: RuntimeAdapter;
  /** Display/provider identity selected by configuration, never by a caller. */
  provider: string;
  /**
   * Ordered configuration-owned provider keys. The Wiring Resolver chooses the
   * first active registry record that matches this exact allow-list.
   */
  providerConfigKeys: readonly string[];
}

export interface RuntimeWiringConfiguration {
  source: RuntimeWiringSource;
  /** Immutable configuration version pinned into an execution plan. */
  configVersion: string;
  bindings: readonly RuntimeBindingConfiguration[];
}

export interface CompiledRuntimeWiring {
  source: RuntimeWiringSource;
  configVersion: string;
  bindings: readonly CompiledRuntimeBinding[];
}

export interface CompiledRuntimeBinding {
  capabilityId: string;
  adapter: RuntimeAdapter;
  provider: string;
  providerConfigKeys: readonly string[];
}

/** The Connection Provider Registry record exposed to activation. */
export interface RuntimeProviderRegistryEntry {
  providerConfigKey: string;
  connectionId: string;
  /** Integration lifecycle state; only active/connected can be activated. */
  status: string;
}

export interface ResolvedRuntimeBinding {
  capabilityId: string;
  adapter: RuntimeAdapter;
  provider: string;
  providerConfigKey: string;
  connectionId: string;
}

export interface ResolvedRuntimeBindings {
  source: RuntimeWiringSource;
  configVersion: string;
  bindings: readonly ResolvedRuntimeBinding[];
}

export interface ActivatedRuntimeManifest {
  /** Changes whenever either configuration or an activated binding changes. */
  manifestVersion: string;
  source: RuntimeWiringSource;
  configVersion: string;
  activatedAt: string;
  bindings: readonly ResolvedRuntimeBinding[];
}

export type ActivatedRuntimeRoute = ResolvedRuntimeBinding;

export class RuntimeWiringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuntimeWiringError";
  }
}

const ACTIVE_CONNECTION_STATUSES = new Set(["active", "connected"]);

function normalized(value: string): string {
  return value.trim().toLowerCase();
}

function freezeBinding<T extends object>(binding: T): Readonly<T> {
  return Object.freeze({ ...binding });
}

/**
 * The explicit deployment profile used until the Configuration Manager has a
 * persistent CompiledTenantConfig store. It is an allow-list, not a provider
 * catalog: a tenant still receives no route until Activation finds a matching
 * active registry record.
 */
export const BOOTSTRAP_WORKBENCH_RUNTIME_WIRING: RuntimeWiringConfiguration = Object.freeze({
  source: "bootstrap",
  configVersion: "bootstrap-workbench-runtime-wiring.v1",
  bindings: Object.freeze([
    Object.freeze({
      capabilityId: "salesforce.account.update",
      adapter: "nango" as const,
      provider: "salesforce",
      providerConfigKeys: Object.freeze(["salesforce"]),
    }),
    Object.freeze({
      capabilityId: "spine.proof.echo",
      adapter: "nango" as const,
      provider: "spine",
      providerConfigKeys: Object.freeze(["spine-proof", "spine_proof"]),
    }),
    Object.freeze({
      capabilityId: "slack.message.send",
      adapter: "nango" as const,
      provider: "slack",
      providerConfigKeys: Object.freeze(["slack"]),
    }),
    Object.freeze({
      capabilityId: "gmail.message.send",
      adapter: "nango" as const,
      provider: "gmail",
      providerConfigKeys: Object.freeze(["gmail", "google-mail"]),
    }),
    Object.freeze({
      capabilityId: "google-calendar.event.create",
      adapter: "nango" as const,
      provider: "google-calendar",
      providerConfigKeys: Object.freeze(["google-calendar"]),
    }),
    Object.freeze({
      capabilityId: "jira.issue.create",
      adapter: "nango" as const,
      provider: "jira",
      providerConfigKeys: Object.freeze(["jira"]),
    }),
    // Host-managed connectivity evidence. These bindings activate only from
    // host-reported registry rows (`managed:` connection refs observed through
    // a host plane such as Devin). They are connectivity routes — the governed
    // execution path fails closed on the `managed` adapter.
    Object.freeze({
      capabilityId: "repo.read",
      adapter: "managed" as const,
      provider: "github",
      providerConfigKeys: Object.freeze(["github"]),
    }),
    Object.freeze({
      capabilityId: "repo.pr.read",
      adapter: "managed" as const,
      provider: "github",
      providerConfigKeys: Object.freeze(["github"]),
    }),
    Object.freeze({
      capabilityId: "infrastructure.inspect",
      adapter: "managed" as const,
      provider: "cloudflare-api",
      providerConfigKeys: Object.freeze(["cloudflare-api"]),
    }),
    Object.freeze({
      capabilityId: "db.branch.manage",
      adapter: "managed" as const,
      provider: "neon",
      providerConfigKeys: Object.freeze(["neon"]),
    }),
    Object.freeze({
      capabilityId: "identity.user.manage",
      adapter: "managed" as const,
      provider: "descope",
      providerConfigKeys: Object.freeze(["descope"]),
    }),
    Object.freeze({
      capabilityId: "connector.discover",
      adapter: "managed" as const,
      provider: "devin",
      providerConfigKeys: Object.freeze(["devin"]),
    }),
    Object.freeze({
      capabilityId: "action.execute",
      adapter: "managed" as const,
      provider: "devin",
      providerConfigKeys: Object.freeze(["devin"]),
    }),
  ]),
});

/**
 * Apply the current tenant configuration projection to the bootstrap profile.
 * A present tenant config can only narrow the profile; it can never introduce
 * a new capability, provider, adapter, or endpoint. Invalid persisted input
 * therefore fails closed to an empty binding set.
 */
export function restrictBootstrapRuntimeWiring(
  configuredProviderKeys: readonly string[],
  configVersion: string
): RuntimeWiringConfiguration {
  const allowed = new Set(configuredProviderKeys.map(normalized).filter(Boolean));
  const bindings = BOOTSTRAP_WORKBENCH_RUNTIME_WIRING.bindings
    .filter((binding) => binding.providerConfigKeys.some((key) => allowed.has(normalized(key))))
    .map((binding) =>
      Object.freeze({
        ...binding,
        providerConfigKeys: Object.freeze(
          binding.providerConfigKeys.filter((key) => allowed.has(normalized(key)))
        ),
      })
    );

  return Object.freeze({
    source: "tenant_spine_config",
    configVersion,
    bindings: Object.freeze(bindings),
  });
}

/** Configuration Manager's compilation boundary. No provider registry is read here. */
export function compileRuntimeWiring(
  configuration: RuntimeWiringConfiguration
): CompiledRuntimeWiring {
  if (!configuration.configVersion.trim()) {
    throw new RuntimeWiringError("Runtime wiring configuration requires a version.");
  }

  const seenCapabilities = new Set<string>();
  const bindings: CompiledRuntimeBinding[] = [];
  for (const binding of configuration.bindings) {
    const capabilityId = binding.capabilityId.trim();
    const provider = binding.provider.trim();
    const providerConfigKeys = [
      ...new Set(binding.providerConfigKeys.map(normalized).filter(Boolean)),
    ];
    if (
      !capabilityId ||
      !provider ||
      (binding.adapter !== "nango" && binding.adapter !== "managed") ||
      providerConfigKeys.length === 0
    ) {
      throw new RuntimeWiringError("Runtime wiring contains an invalid capability binding.");
    }
    if (seenCapabilities.has(capabilityId)) {
      throw new RuntimeWiringError(`Runtime wiring has more than one binding for ${capabilityId}.`);
    }
    seenCapabilities.add(capabilityId);
    bindings.push(
      freezeBinding({
        capabilityId,
        adapter: binding.adapter,
        provider,
        providerConfigKeys: Object.freeze(providerConfigKeys),
      })
    );
  }

  return Object.freeze({
    source: configuration.source,
    configVersion: configuration.configVersion,
    bindings: Object.freeze(bindings),
  });
}

/**
 * Wiring Resolver. It resolves only configuration-declared provider keys
 * against already-known registry entries. It never enumerates a provider
 * catalog or chooses an adapter that configuration did not declare.
 */
export function resolveRuntimeBindings(
  configuration: CompiledRuntimeWiring,
  registry: readonly RuntimeProviderRegistryEntry[]
): ResolvedRuntimeBindings {
  const bindings: ResolvedRuntimeBinding[] = [];
  for (const configuredBinding of configuration.bindings) {
    const registryEntry = configuredBinding.providerConfigKeys
      .map((providerConfigKey) =>
        registry.find(
          (entry) =>
            normalized(entry.providerConfigKey) === providerConfigKey &&
            Boolean(entry.connectionId.trim()) &&
            ACTIVE_CONNECTION_STATUSES.has(normalized(entry.status))
        )
      )
      .find((entry): entry is RuntimeProviderRegistryEntry => Boolean(entry));

    if (!registryEntry) continue;
    bindings.push(
      freezeBinding({
        capabilityId: configuredBinding.capabilityId,
        adapter: configuredBinding.adapter,
        provider: configuredBinding.provider,
        providerConfigKey: normalized(registryEntry.providerConfigKey),
        connectionId: registryEntry.connectionId.trim(),
      })
    );
  }

  return Object.freeze({
    source: configuration.source,
    configVersion: configuration.configVersion,
    bindings: Object.freeze(bindings),
  });
}

/**
 * Activation materializes a snapshot. Its version is deterministic across the
 * configuration version and exact connection bindings, so an execution plan
 * can pin the route it was prepared against.
 */
export function activateRuntimeBindings(
  resolved: ResolvedRuntimeBindings,
  activatedAt = new Date().toISOString()
): ActivatedRuntimeManifest {
  const routeFingerprint =
    resolved.bindings
      .map(
        (binding) =>
          `${binding.capabilityId}:${binding.adapter}:${binding.providerConfigKey}:${binding.connectionId}`
      )
      .join("|") || "empty";
  return Object.freeze({
    manifestVersion: `${resolved.configVersion}:${routeFingerprint}`,
    source: resolved.source,
    configVersion: resolved.configVersion,
    activatedAt,
    bindings: Object.freeze(resolved.bindings.map((binding) => freezeBinding(binding))),
  });
}

/**
 * Routing boundary. A capability has no connected route unless activation put
 * it in this manifest. No static definition or provider registry lookup is
 * available to callers of this function.
 */
export function selectActivatedRuntimeRoute(
  manifest: ActivatedRuntimeManifest,
  capabilityId: string
): ActivatedRuntimeRoute | null {
  return manifest.bindings.find((binding) => binding.capabilityId === capabilityId) || null;
}

export function isActivatedRuntimeRoute(
  manifest: ActivatedRuntimeManifest,
  route: Pick<
    ActivatedRuntimeRoute,
    "capabilityId" | "adapter" | "provider" | "providerConfigKey" | "connectionId"
  >
): boolean {
  const selected = selectActivatedRuntimeRoute(manifest, route.capabilityId);
  return Boolean(
    selected &&
    selected.adapter === route.adapter &&
    selected.provider === route.provider &&
    selected.providerConfigKey === normalized(route.providerConfigKey) &&
    selected.connectionId === route.connectionId
  );
}
