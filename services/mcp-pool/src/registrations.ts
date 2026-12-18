import publicToolContract from '../../mcp-connector/contracts/public-tools.json'

export type McpServerExposure = 'public_edge' | 'internal_control_plane' | 'engineering_dev'
export type McpServerProfile = 'runtime' | 'dev'
export type McpObservationState = 'declared_only' | 'observed' | 'degraded' | 'unavailable'
export type ResolutionStage =
  | 'host_native'
  | 'spine_canonical'
  | 'managed_live'
  | 'spine_cache'
  | 'activation_required'
  | 'unavailable'

export interface RatifiedPublicTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

export interface SpineNetworkMcpClientConfig {
  readonly serverKey: 'spinenetworkMCP'
  readonly transport: 'streamable-http'
  readonly url: 'https://mcp.spineworkspace.com/mcp'
  readonly env: {
    readonly SPINEWORKSPACE_MCP_URL: 'https://mcp.spineworkspace.com'
    readonly SPINEWORKSPACE_TENANT_ID: string
    readonly SPINEWORKSPACE_ORGANIZATION_ID: string
    readonly SPINEWORKSPACE_CLIENT_ID: string
    readonly SPINEWORKSPACE_ACCOUNT_ID?: string
  }
  readonly auth: {
    readonly scheme: 'one-auth-oauth2'
    readonly issuer: 'https://auth.spineworkspace.com'
    readonly audience: 'spine-runtime'
  }
}

export interface McpServerRegistration {
  readonly id: string
  readonly name: string
  readonly registryIdentifier: string
  readonly description: string
  readonly servicePath: string
  readonly serverManifestPath: string
  readonly exposure: McpServerExposure
  readonly profile: McpServerProfile
  readonly publiclyExposed: boolean
  readonly transport: 'streamable-http' | 'stdio'
  readonly endpoint: string | null
  readonly authScheme: 'one-auth-oauth2' | 'internal-service-binding'
  readonly allowedTenants: readonly string[]
  readonly ratifiedToolCount: number | null
  readonly observation: McpObservationState
  readonly runtimePortability: 'worker_configured' | 'adapter_required'
  readonly capabilities: readonly string[]
}

export interface HostEnvironmentRecord {
  readonly hostId: string
  readonly displayName: string
  readonly hostFamily: string
  readonly pluginPath: string
  readonly inventoryState: 'discovered' | 'declared'
  readonly bindingState: 'unbound'
  readonly authorized: false
  readonly eligible: false
  readonly executable: false
  readonly discoveryIsNotEligibility: true
  readonly reason: 'discovery_is_not_eligibility'
}

export interface CapabilityBindingInput {
  readonly kind: 'host_native' | 'managed_live'
  readonly hostId?: string
  readonly providerId?: string
  readonly capability: string
  readonly authorized: boolean
  readonly healthy: boolean
  readonly denied?: boolean
}

export interface CapabilityResolutionRequest {
  readonly capability: string
  readonly mutating?: boolean
  readonly hasCanonicalContext?: boolean
  readonly hasCache?: boolean
  readonly bindings?: readonly CapabilityBindingInput[]
}

export interface CapabilityResolutionResult {
  readonly tenantId: string
  readonly capability: string
  readonly stage: ResolutionStage
  readonly executable: boolean
  readonly approvalRequired: boolean
  readonly terminalDenial: boolean
  readonly providerSource: string | null
  readonly reason: string
}

export const SPINE_NETWORK_RATIFIED_TOOLS: readonly RatifiedPublicTool[] = Object.freeze(
  (publicToolContract as RatifiedPublicTool[]).map(tool =>
    Object.freeze({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }),
  ),
)

if (
  SPINE_NETWORK_RATIFIED_TOOLS.length !== 29 ||
  new Set(SPINE_NETWORK_RATIFIED_TOOLS.map(tool => tool.name)).size !== 29
) {
  throw new Error('MCP Pool requires the exact 29 ratified public Spine Network MCP tools')
}

export function buildSpineNetworkMcpConfig(params?: {
  tenantId?: string
  organizationId?: string
  clientId?: string
  accountId?: string
}): SpineNetworkMcpClientConfig {
  const env: {
    SPINEWORKSPACE_MCP_URL: 'https://mcp.spineworkspace.com'
    SPINEWORKSPACE_TENANT_ID: string
    SPINEWORKSPACE_ORGANIZATION_ID: string
    SPINEWORKSPACE_CLIENT_ID: string
    SPINEWORKSPACE_ACCOUNT_ID?: string
  } = {
    SPINEWORKSPACE_MCP_URL: 'https://mcp.spineworkspace.com',
    SPINEWORKSPACE_TENANT_ID: params?.tenantId || '${SPINEWORKSPACE_TENANT_ID}',
    SPINEWORKSPACE_ORGANIZATION_ID: params?.organizationId || '${SPINEWORKSPACE_ORGANIZATION_ID}',
    SPINEWORKSPACE_CLIENT_ID: params?.clientId || '${SPINEWORKSPACE_CLIENT_ID}',
  }
  if (params?.accountId) {
    env.SPINEWORKSPACE_ACCOUNT_ID = params.accountId
  }
  return {
    serverKey: 'spinenetworkMCP',
    transport: 'streamable-http',
    url: 'https://mcp.spineworkspace.com/mcp',
    env,
    auth: {
      scheme: 'one-auth-oauth2',
      issuer: 'https://auth.spineworkspace.com',
      audience: 'spine-runtime',
    },
  }
}

/**
 * Canonical first-party MCP Server registrations.
 *
 * Rule R27: Public host configs expose "spinenetworkMCP" with parameterized
 * SPINEWORKSPACE_MCP_URL (https://mcp.spineworkspace.com) and tenant/org/client
 * identifiers — never bare https://mcp-gateway.spineworkspace.com/mcp.
 *
 * Rule R28: "Spine MCP" uses allowedTenants: [] (dynamic tenant binding) and
 * projects the exact 29 ratified public semantic tools. Internal control-plane
 * and engineering MCP servers are never exposed on the public edge.
 */
export const MCP_SERVER_REGISTRATIONS: readonly McpServerRegistration[] = Object.freeze([
  {
    id: 'spinenetworkMCP',
    name: 'Spine MCP',
    registryIdentifier: 'com.spineworkspace/spine-network',
    description:
      'Authenticated public Spine Network MCP edge exposing the ratified 29 semantic tools for continuity, context, memory, and governed action proposals.',
    servicePath: 'services/mcp-connector',
    serverManifestPath: 'services/mcp-connector/server.json',
    exposure: 'public_edge',
    profile: 'runtime',
    publiclyExposed: true,
    transport: 'streamable-http',
    endpoint: 'https://mcp.spineworkspace.com/mcp',
    authScheme: 'one-auth-oauth2',
    allowedTenants: [],
    ratifiedToolCount: SPINE_NETWORK_RATIFIED_TOOLS.length,
    observation: 'declared_only',
    runtimePortability: 'adapter_required',
    capabilities: SPINE_NETWORK_RATIFIED_TOOLS.map(tool => tool.name),
  },
  {
    id: 'mcp-gateway',
    name: 'Spine MCP Gateway',
    registryIdentifier: 'com.spineworkspace/mcp-gateway',
    description:
      'Internal federated MCP gateway mediating tenant context, policy, vault references, and upstream proxy routes behind the public edge.',
    servicePath: 'services/mcp-gateway',
    serverManifestPath: 'services/mcp-gateway/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'worker_configured',
    capabilities: ['gateway.proxy', 'gateway.fabric.context', 'gateway.vault.reference'],
  },
  {
    id: 'mcp-pool',
    name: 'Tenant MCP Pool & Registry',
    registryIdentifier: 'com.spineworkspace/mcp-pool',
    description:
      'Internal tenant MCP pool lifecycle, capability resolution, and host-environment discovery projection boundary.',
    servicePath: 'services/mcp-pool',
    serverManifestPath: 'services/mcp-pool/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'adapter_required',
    capabilities: ['mcp.pool.inspect', 'mcp.registry.list', 'mcp.capability.resolve'],
  },
  {
    id: 'ai-provider-mcp',
    name: 'AI Provider MCP',
    registryIdentifier: 'com.spineworkspace/ai-provider-mcp',
    description:
      'Internal MCP server for governed model-provider discovery and catalog routing via models.dev contracts.',
    servicePath: 'services/ai-provider-mcp',
    serverManifestPath: 'services/ai-provider-mcp/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'worker_configured',
    capabilities: ['ai.providers.list', 'ai.models.catalog', 'ai.routes.inspect'],
  },
  {
    id: 'deployment-mcp',
    name: 'Deployment MCP',
    registryIdentifier: 'com.spineworkspace/deployment-mcp',
    description:
      'Internal governed deployment planning, preflight checks, and readback verification MCP server.',
    servicePath: 'services/deployment-mcp',
    serverManifestPath: 'services/deployment-mcp/server.json',
    exposure: 'engineering_dev',
    profile: 'dev',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'worker_configured',
    capabilities: ['deploy.plan', 'deploy.preflight', 'deploy.readback'],
  },
  {
    id: 'dev-mcp',
    name: 'Engineering Dev MCP',
    registryIdentifier: 'com.spineworkspace/dev-mcp',
    description:
      'Internal Profile 1 engineering MCP server for repository diagnostics, bounded delegation, and contract evidence checks.',
    servicePath: 'services/dev-mcp',
    serverManifestPath: 'services/dev-mcp/server.json',
    exposure: 'engineering_dev',
    profile: 'dev',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'worker_configured',
    capabilities: ['dev.routes.diagnose', 'dev.contracts.verify', 'dev.agent.delegate'],
  },
  {
    id: 'integration-management-mcp',
    name: 'Integration Management MCP',
    registryIdentifier: 'com.spineworkspace/integration-management-mcp',
    description:
      'Internal canonical capability registry authority managing connectors, schemas, sync lifecycles, and webhooks.',
    servicePath: 'services/integration-management-mcp',
    serverManifestPath: 'services/integration-management-mcp/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'worker_configured',
    capabilities: ['integrations.connectors', 'integrations.schemas', 'integrations.sync', 'integrations.webhooks'],
  },
  {
    id: 'provider-management-mcp',
    name: 'Provider Management MCP',
    registryIdentifier: 'com.spineworkspace/provider-management-mcp',
    description:
      'Internal provider application, OAuth lifecycle, and connection health MCP server used behind Hermes governance.',
    servicePath: 'services/provider-management-mcp',
    serverManifestPath: 'services/provider-management-mcp/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    ratifiedToolCount: null,
    observation: 'declared_only',
    runtimePortability: 'worker_configured',
    capabilities: ['providers.list', 'providers.health', 'apps.manage', 'connections.manage', 'oauth.manage'],
  },
])

export const HOST_ENVIRONMENT_CATALOG = Object.freeze([
  { hostId: 'claude-code', displayName: 'Claude Code', hostFamily: 'claude', pluginPath: 'plugins/claude-code' },
  { hostId: 'claude-desktop', displayName: 'Claude Desktop', hostFamily: 'claude', pluginPath: 'plugins/claude-desktop' },
  { hostId: 'cursor', displayName: 'Cursor', hostFamily: 'cursor', pluginPath: 'plugins/cursor' },
  { hostId: 'antigravity', displayName: 'Antigravity', hostFamily: 'gemini', pluginPath: 'plugins/antigravity' },
  { hostId: 'gemini-cli', displayName: 'Gemini CLI', hostFamily: 'gemini', pluginPath: 'plugins/gemini-cli' },
  { hostId: 'chatgpt', displayName: 'OpenAI ChatGPT', hostFamily: 'chatgpt', pluginPath: 'plugins/chatgpt' },
  { hostId: 'codex', displayName: 'OpenAI Codex', hostFamily: 'codex', pluginPath: 'plugins/codex' },
  { hostId: 'vscode-copilot', displayName: 'VS Code & GitHub Copilot', hostFamily: 'copilot', pluginPath: 'plugins/vscode-copilot' },
  { hostId: 'windsurf', displayName: 'Windsurf', hostFamily: 'windsurf', pluginPath: 'plugins/windsurf' },
  { hostId: 'opencode', displayName: 'OpenCode', hostFamily: 'opencode', pluginPath: 'plugins/opencode' },
  { hostId: 'kimi', displayName: 'Kimi Code', hostFamily: 'kimi', pluginPath: 'plugins/kimi' },
  { hostId: 'grok', displayName: 'Grok & Grok Build', hostFamily: 'grok', pluginPath: 'plugins/grok' },
  { hostId: 'generic-mcp', displayName: 'Generic MCP Client', hostFamily: 'generic', pluginPath: 'plugins/generic-mcp' },
] as const)

export function isTenantAllowedForRegistration(registration: McpServerRegistration, tenantId: string): boolean {
  if (!tenantId || !tenantId.trim()) return false
  if (registration.allowedTenants.length === 0) return true
  return registration.allowedTenants.includes(tenantId)
}

export function projectHostEnvironmentInventory(discoveredHostIds: readonly string[] = []): HostEnvironmentRecord[] {
  const discoveredSet = new Set(discoveredHostIds)
  return HOST_ENVIRONMENT_CATALOG.map(host => ({
    hostId: host.hostId,
    displayName: host.displayName,
    hostFamily: host.hostFamily,
    pluginPath: host.pluginPath,
    inventoryState: discoveredSet.has(host.hostId) ? 'discovered' : 'declared',
    bindingState: 'unbound',
    authorized: false,
    eligible: false,
    executable: false,
    discoveryIsNotEligibility: true,
    reason: 'discovery_is_not_eligibility',
  }))
}

export function resolveTenantCapability(
  tenantId: string,
  request: CapabilityResolutionRequest,
): CapabilityResolutionResult {
  const mutating = Boolean(request.mutating)
  const bindings = (request.bindings || []).filter(item => item.capability === request.capability)

  // Authorization denial is terminal — never fall back into another credential route.
  const deniedBinding = bindings.find(item => item.denied)
  if (deniedBinding) {
    return {
      tenantId,
      capability: request.capability,
      stage: 'unavailable',
      executable: false,
      approvalRequired: mutating,
      terminalDenial: true,
      providerSource: deniedBinding.hostId || deniedBinding.providerId || null,
      reason: 'authorization_denial_is_terminal',
    }
  }

  // 1. Host-native authorized & healthy capability
  const hostNative = bindings.find(item => item.kind === 'host_native' && item.authorized && item.healthy)
  if (hostNative) {
    return {
      tenantId,
      capability: request.capability,
      stage: 'host_native',
      executable: !mutating,
      approvalRequired: mutating,
      terminalDenial: false,
      providerSource: hostNative.hostId || 'host',
      reason: mutating ? 'host_native_requires_explicit_human_approval' : 'resolved_via_authorized_host_native_binding',
    }
  }

  // 2. Spine canonical context (non-mutating reads)
  if (!mutating && request.hasCanonicalContext) {
    return {
      tenantId,
      capability: request.capability,
      stage: 'spine_canonical',
      executable: true,
      approvalRequired: false,
      terminalDenial: false,
      providerSource: 'spine-fabric',
      reason: 'resolved_via_spine_canonical_context',
    }
  }

  // 3. Managed live authorized & healthy capability
  const managedLive = bindings.find(item => item.kind === 'managed_live' && item.authorized && item.healthy)
  if (managedLive) {
    return {
      tenantId,
      capability: request.capability,
      stage: 'managed_live',
      executable: !mutating,
      approvalRequired: mutating,
      terminalDenial: false,
      providerSource: managedLive.providerId || 'managed-provider',
      reason: mutating ? 'managed_live_requires_explicit_human_approval' : 'resolved_via_authorized_managed_binding',
    }
  }

  // 4. Spine cache (non-mutating reads)
  if (!mutating && request.hasCache) {
    return {
      tenantId,
      capability: request.capability,
      stage: 'spine_cache',
      executable: true,
      approvalRequired: false,
      terminalDenial: false,
      providerSource: 'spine-cache',
      reason: 'resolved_via_spine_cache',
    }
  }

  // 5. Known capability without authorized healthy binding -> activation_required
  const knownPublicTool = SPINE_NETWORK_RATIFIED_TOOLS.some(tool => tool.name === request.capability)
  const knownServerCapability = MCP_SERVER_REGISTRATIONS.some(server => server.capabilities.includes(request.capability))
  if (knownPublicTool || knownServerCapability || bindings.length > 0) {
    return {
      tenantId,
      capability: request.capability,
      stage: 'activation_required',
      executable: false,
      approvalRequired: mutating,
      terminalDenial: false,
      providerSource: null,
      reason: 'binding_or_authorization_required',
    }
  }

  // 6. Unknown capability -> unavailable
  return {
    tenantId,
    capability: request.capability,
    stage: 'unavailable',
    executable: false,
    approvalRequired: mutating,
    terminalDenial: false,
    providerSource: null,
    reason: 'capability_not_registered',
  }
}
