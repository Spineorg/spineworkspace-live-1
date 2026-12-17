import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { syncMcpEcosystem } from '../tools/sync-mcp-ecosystem.mjs'
import { syncAgentClientConfigs } from '../scripts/mcp/render-agent-configs.mjs'
import mcpPoolApp from '../services/mcp-pool/dist/index.js'

const root = new URL('..', import.meta.url).pathname

test('MCP ecosystem manifests, server.json descriptors, and 13 host plugins have zero drift or policy violations', () => {
  const result = syncMcpEcosystem(root, { check: true })
  assert.equal(result.ok, true, `Drift or policy violations: ${JSON.stringify(result)}`)
  assert.deepEqual(result.drifted, [])
  assert.deepEqual(result.policyViolations, [])
  assert.equal(result.summary.firstPartyServers, 9)
  assert.equal(result.summary.generatedServerManifests, 8)
  assert.equal(result.summary.hostPlugins, 13)
  assert.equal(result.summary.ratifiedPublicTools, 29)
})

test('coding-agent client MCP projections match agent-clients.json and engineering profile with zero drift', () => {
  const result = syncAgentClientConfigs(root, { check: true })
  assert.equal(result.ok, true, `Agent client config drift: ${JSON.stringify(result)}`)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.drifted, [])
  assert.equal(result.clients.length, 5)
})

test('canonical MCP registry separates public edge from internal servers and enforces Rule R27 across all host plugins', () => {
  const registry = JSON.parse(readFileSync(join(root, 'config/mcp/registry.json'), 'utf8'))
  assert.equal(registry.version, 'spine-mcp-registry.v1')
  assert.equal(registry.observation, 'declared_only')
  assert.equal(registry.invariants.publicServerKey, 'spinenetworkMCP')
  assert.equal(registry.invariants.ratifiedPublicToolCount, 29)

  const publicServers = registry.firstPartyServers.filter(server => server.publiclyExposed)
  const internalServers = registry.firstPartyServers.filter(server => !server.publiclyExposed)
  assert.equal(publicServers.length, 2)
  assert.equal(internalServers.length, 7)

  for (const server of registry.firstPartyServers) {
    const manifest = JSON.parse(readFileSync(join(root, server.serverManifestPath), 'utf8'))
    assert.equal(manifest.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json')
    assert.equal(typeof manifest.name, 'string')
    if (!server.publiclyExposed) {
      assert.equal(manifest.remotes, undefined, `Internal MCP server ${server.id} must not declare a public remote endpoint`)
    }
  }

  const pluginRegistry = JSON.parse(readFileSync(join(root, 'plugins/registry.json'), 'utf8'))
  assert.equal(pluginRegistry.plugins.length, 13)
  for (const plugin of pluginRegistry.plugins) {
    assert.equal(plugin.mcpServerKey, 'spinenetworkMCP')
    assert.equal(plugin.endpoint, 'https://mcp.spineworkspace.com/mcp')
    assert.equal(plugin.published, false)
    for (const relFile of plugin.files) {
      const content = readFileSync(join(root, plugin.directory, relFile), 'utf8')
      assert(!content.includes('https://mcp-gateway.spineworkspace.com/mcp'), `${plugin.id}/${relFile} must not use bare mcp-gateway URL`)
      assert(!content.includes('DESCOPE_HOST_KEY'), `${plugin.id}/${relFile} must not embed retired Descope keys`)
      assert(!/(ghp_|sk_live_|cfut_|eyJ)/.test(content), `${plugin.id}/${relFile} must not embed raw credentials`)
      if (relFile !== 'README.md' && !relFile.endsWith('marketplace.json') && !relFile.endsWith('plugin.json')) {
        assert(content.includes('spinenetworkMCP'), `${plugin.id}/${relFile} must expose spinenetworkMCP`)
        assert(content.includes('SPINEWORKSPACE_MCP_URL'), `${plugin.id}/${relFile} must parameterize SPINEWORKSPACE_MCP_URL`)
        assert(content.includes('SPINEWORKSPACE_TENANT_ID'), `${plugin.id}/${relFile} must parameterize SPINEWORKSPACE_TENANT_ID`)
      }
    }
  }
})

test('services/mcp-pool enforces Rule R27/R28, 29 ratified tools, Discovery != Eligibility, and host-first resolution', async () => {
  const poolRes = await mcpPoolApp.request('/api/v1/pools/tenant-alpha?discoveredHosts=cursor,claude-code')
  assert.equal(poolRes.status, 200)
  const pool = await poolRes.json()
  assert.equal(pool.tenant, 'tenant-alpha')
  assert.equal(pool.installableByCurrentEvidence, 0)
  assert.equal(pool.ratifiedPublicToolsCount, 29)
  assert.equal(pool.spinenetworkMCP.serverKey, 'spinenetworkMCP')
  assert.equal(pool.spinenetworkMCP.env.SPINEWORKSPACE_MCP_URL, 'https://mcp.spineworkspace.com')
  assert.equal(pool.spinenetworkMCP.env.SPINEWORKSPACE_TENANT_ID, 'tenant-alpha')
  const spineReg = pool.registrations.find(reg => reg.id === 'spinenetworkMCP')
  assert.ok(spineReg)
  assert.deepEqual(spineReg.allowedTenants, [])
  assert.equal(pool.hostInventory.discoveryIsNotEligibility, true)
  const cursorHost = pool.hostInventory.hosts.find(host => host.hostId === 'cursor')
  assert.equal(cursorHost.inventoryState, 'discovered')
  assert.equal(cursorHost.authorized, false)
  assert.equal(cursorHost.eligible, false)
  assert.equal(cursorHost.executable, false)

  const pubToolsRes = await mcpPoolApp.request('/api/v1/registry/tools/public')
  assert.equal(pubToolsRes.status, 200)
  const pubTools = await pubToolsRes.json()
  assert.equal(pubTools.count, 29)
  assert.equal(pubTools.internalBridgeToolsIncluded, false)

  const pubEdgeRes = await mcpPoolApp.request('/api/v1/registry?exposure=public_edge')
  assert.equal(pubEdgeRes.status, 200)
  const pubEdge = await pubEdgeRes.json()
  assert.equal(pubEdge.totalServers, 1)
  assert.equal(pubEdge.servers[0].id, 'spinenetworkMCP')

  // Host-first read beats managed_live & spine_canonical
  const readRes = await mcpPoolApp.request('/api/v1/pools/tenant-alpha/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capability: 'get_context',
      hasCanonicalContext: true,
      bindings: [
        { kind: 'managed_live', providerId: 'hubspot', capability: 'get_context', authorized: true, healthy: true },
        { kind: 'host_native', hostId: 'claude-code', capability: 'get_context', authorized: true, healthy: true },
      ],
    }),
  })
  assert.equal(readRes.status, 200)
  const readBody = await readRes.json()
  assert.equal(readBody.stage, 'host_native')
  assert.equal(readBody.executable, true)
  assert.equal(readBody.approvalRequired, false)

  // Consequential write requires explicit human approval even with authorized host binding
  const writeRes = await mcpPoolApp.request('/api/v1/pools/tenant-alpha/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capability: 'prepare_action',
      mutating: true,
      bindings: [
        { kind: 'host_native', hostId: 'cursor', capability: 'prepare_action', authorized: true, healthy: true },
      ],
    }),
  })
  assert.equal(writeRes.status, 200)
  const writeBody = await writeRes.json()
  assert.equal(writeBody.stage, 'host_native')
  assert.equal(writeBody.executable, false)
  assert.equal(writeBody.approvalRequired, true)

  // Authorization denial is terminal — never falls back to managed_live or spine_canonical
  const deniedRes = await mcpPoolApp.request('/api/v1/pools/tenant-alpha/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      capability: 'get_context',
      hasCanonicalContext: true,
      bindings: [
        { kind: 'host_native', hostId: 'cursor', capability: 'get_context', authorized: false, healthy: true, denied: true },
        { kind: 'managed_live', providerId: 'hubspot', capability: 'get_context', authorized: true, healthy: true },
      ],
    }),
  })
  assert.equal(deniedRes.status, 403)
  const deniedBody = await deniedRes.json()
  assert.equal(deniedBody.stage, 'unavailable')
  assert.equal(deniedBody.terminalDenial, true)
  assert.equal(deniedBody.executable, false)

  // Known tool without binding resolves as activation_required
  const unboundRes = await mcpPoolApp.request('/api/v1/pools/tenant-alpha/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ capability: 'get_context' }),
  })
  assert.equal(unboundRes.status, 200)
  const unboundBody = await unboundRes.json()
  assert.equal(unboundBody.stage, 'activation_required')
  assert.equal(unboundBody.executable, false)
})
