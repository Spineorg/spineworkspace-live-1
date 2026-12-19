import { createService, startService } from '../../shared/service'
import {
  buildSpineNetworkMcpConfig,
  isTenantAllowedForRegistration,
  MCP_SERVER_REGISTRATIONS,
  projectHostEnvironmentInventory,
  resolveTenantCapability,
  SPINE_NETWORK_RATIFIED_TOOLS,
  type CapabilityResolutionRequest,
  type McpServerExposure,
  type McpServerProfile,
} from './registrations'
import { TenantMcpPool } from './tenant-mcp-pool'

export { TenantMcpPool }

export function createMcpPoolApp() {
  const tenantPools = new Map<string, TenantMcpPool>()
  const getTenantPool = (tenant: string): TenantMcpPool => {
    let pool = tenantPools.get(tenant)
    if (!pool) {
      pool = new TenantMcpPool(undefined, undefined, tenant)
      tenantPools.set(tenant, pool)
    }
    return pool
  }

  const app = createService({
    name: 'mcp-pool',
    version: '2026-12-17.v1',
    owner: 'Capability Fabric',
    contract: 'tenant-mcp-pool.v1',
  })

  app.get('/api/v1/pools/:tenant', c => {
    const tenant = c.req.param('tenant')
    const organizationId = c.req.query('organizationId') || '${SPINEWORKSPACE_ORGANIZATION_ID}'
    const clientId = c.req.query('clientId') || '${SPINEWORKSPACE_CLIENT_ID}'
    const accountId = c.req.query('accountId') || undefined
    const discoveredHosts = (c.req.query('discoveredHosts') || '')
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)

    const eligibleRegistrations = MCP_SERVER_REGISTRATIONS.filter(registration =>
      isTenantAllowedForRegistration(registration, tenant),
    )

    return c.json({
      tenant,
      poolId: `mcp-pool:${tenant}`,
      lifecycle: {
        available: true,
        installed: false,
        bound: false,
        enabled: false,
        healthy: false,
        authorized: false,
        executable: false,
      },
      installableByCurrentEvidence: 0,
      spinenetworkMCP: buildSpineNetworkMcpConfig({
        tenantId: tenant,
        organizationId,
        clientId,
        accountId,
      }),
      ratifiedPublicToolsCount: SPINE_NETWORK_RATIFIED_TOOLS.length,
      registrations: eligibleRegistrations.map(registration => ({
        id: registration.id,
        name: registration.name,
        registryIdentifier: registration.registryIdentifier,
        exposure: registration.exposure,
        profile: registration.profile,
        publiclyExposed: registration.publiclyExposed,
        allowedTenants: registration.allowedTenants,
        observation: registration.observation,
        runtimePortability: registration.runtimePortability,
      })),
      hostInventory: {
        discoveryIsNotEligibility: true,
        hosts: projectHostEnvironmentInventory(discoveredHosts),
      },
      note: 'Catalog visibility, host discovery, and tenant pool declaration do not grant execution permission.',
    })
  })

  app.get('/api/v1/registry', c => {
    const exposure = c.req.query('exposure') as McpServerExposure | undefined
    const profile = c.req.query('profile') as McpServerProfile | undefined

    const servers = MCP_SERVER_REGISTRATIONS.filter(server => {
      if (exposure && server.exposure !== exposure) return false
      if (profile && server.profile !== profile) return false
      return true
    })

    return c.json({
      version: 'spine-mcp-registry.v1',
      observation: 'declared_only',
      publicEdgeServerId: 'spinenetworkMCP',
      ratifiedPublicToolsCount: SPINE_NETWORK_RATIFIED_TOOLS.length,
      totalServers: servers.length,
      servers,
    })
  })

  app.get('/api/v1/registry/servers/:id', c => {
    const id = c.req.param('id')
    const server = MCP_SERVER_REGISTRATIONS.find(
      item => item.id === id || item.registryIdentifier === id,
    )
    if (!server) {
      return c.json({ error: 'mcp_server_not_found', id }, 404)
    }
    return c.json({
      version: 'spine-mcp-registry.v1',
      observation: server.observation,
      server,
    })
  })

  app.get('/api/v1/registry/tools/public', c => {
    return c.json({
      contract: 'spine-network-public-tools.v1',
      serverKey: 'spinenetworkMCP',
      count: SPINE_NETWORK_RATIFIED_TOOLS.length,
      internalBridgeToolsIncluded: false,
      tools: SPINE_NETWORK_RATIFIED_TOOLS,
    })
  })

  app.get('/api/v1/hosts', c => {
    const discoveredHosts = (c.req.query('discovered') || '')
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)
    const hosts = projectHostEnvironmentInventory(discoveredHosts)
    return c.json({
      version: 'spine-host-inventory.v1',
      discoveryIsNotEligibility: true,
      totalHosts: hosts.length,
      discoveredCount: hosts.filter(host => host.inventoryState === 'discovered').length,
      authorizedCount: 0,
      hosts,
    })
  })

  app.post('/api/v1/pools/:tenant/resolve', async c => {
    const tenant = c.req.param('tenant')
    let payload: CapabilityResolutionRequest
    try {
      payload = await c.req.json<CapabilityResolutionRequest>()
    } catch {
      return c.json({ error: 'invalid_json_body' }, 400)
    }
    if (!payload?.capability || typeof payload.capability !== 'string') {
      return c.json({ error: 'capability_required' }, 400)
    }
    const resolution = resolveTenantCapability(tenant, payload)
    const status = resolution.terminalDenial ? 403 : 200
    return c.json(resolution, status)
  })

  app.post('/api/v1/pools/:tenant/publish', async c => {
    const tenant = c.req.param('tenant')
    let payload: Parameters<TenantMcpPool['publish']>[0]
    try {
      payload = await c.req.json<Parameters<TenantMcpPool['publish']>[0]>()
    } catch {
      return c.json({ ok: false, error: 'invalid_json_body' }, 400)
    }
    const result = await getTenantPool(tenant).publish({ ...payload, tenantId: tenant })
    return c.json(result, result.ok ? 200 : 400)
  })

  app.post('/api/v1/pools/:tenant/revoke', async c => {
    const tenant = c.req.param('tenant')
    let payload: { bindingId?: string; actorId?: string; reason?: string }
    try {
      payload = await c.req.json<{ bindingId?: string; actorId?: string; reason?: string }>()
    } catch {
      return c.json({ ok: false, error: 'invalid_json_body' }, 400)
    }
    if (!payload?.bindingId) {
      return c.json({ ok: false, error: 'bindingId_required' }, 400)
    }
    const result = await getTenantPool(tenant).revokeBinding({
      tenantId: tenant,
      bindingId: payload.bindingId,
      actorId: payload.actorId ?? 'system',
      reason: payload.reason ?? 'revoked',
    })
    return c.json(result, result.ok ? 200 : 403)
  })

  app.get('/api/v1/pools/:tenant/bindings/:bindingId', async c => {
    const tenant = c.req.param('tenant')
    const bindingId = c.req.param('bindingId')
    const status = await getTenantPool(tenant).getBindingStatus(tenant, bindingId)
    return c.json(status, status.usable ? 200 : 403)
  })

  app.get('/api/v1/pools/:tenant/capabilities', async c => {
    const tenant = c.req.param('tenant')
    const capabilities = await getTenantPool(tenant).listCapabilities(tenant)
    return c.json({
      tenant,
      publicToolContractCount: SPINE_NETWORK_RATIFIED_TOOLS.length,
      capabilities,
    })
  })

  app.get('/api/v1/pools/:tenant/capabilities/:capabilityId/route', async c => {
    const tenant = c.req.param('tenant')
    const capabilityId = c.req.param('capabilityId')
    const route = await getTenantPool(tenant).resolveCapability(tenant, capabilityId)
    return c.json(route, route.eligible ? 200 : 403)
  })

  return app
}

const app = createMcpPoolApp()
startService(app, 4104)
export default app
