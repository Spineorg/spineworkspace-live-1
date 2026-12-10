import test from 'node:test'
import assert from 'node:assert/strict'
import { RATIFIED_PUBLIC_TOOLS, TOOLS, getSpineNetworkDiscovery } from 'iw-spine-network'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { getInternalTools } from '../src/catalog'
import { publicToolNames, publicTools } from '../src/registry'
import { createMcpApp } from '../src/index'

test('runtime tools/list exactly matches the independently installed 1.1.0 client contract', () => {
  assert.equal(RATIFIED_PUBLIC_TOOLS.length, 29)
  assert.equal(TOOLS.length, 29)
  assert.deepEqual(publicTools, TOOLS)
  assert.deepEqual(publicToolNames, RATIFIED_PUBLIC_TOOLS.map(tool => tool.name))
})

test('public discovery and transport align with the published package', () => {
  const discovery = getSpineNetworkDiscovery()
  assert.equal(discovery.capabilities.toolsCount, 29)
  assert.equal(discovery.endpoints.streamableHttpPath, '/mcp')
  assert(discovery.supportedTransports.includes('streamable-http'))
})

test('internal aliases, domain skills, candidate RAG and Continuity Bridge never enter public tools', () => {
  const internal = getInternalTools()
  assert(internal.length > publicTools.length)
  assert(internal.every(tool => tool.visibility === 'internal'))
  for (const name of ['project_context', 'relay_state', 'handoff_agent', 'skill-discovery', 'skill-triage']) {
    assert(internal.some(tool => tool.name === name))
    assert(!publicToolNames.includes(name))
  }
  for (const name of publicToolNames) {
    assert(!/^(cap-|skill-|rag_)/.test(name))
  }
  assert.equal(new Set(publicToolNames).size, 29)
})


test('an independent MCP SDK client completes initialize, tools/list and tools/call over HTTP', async () => {
  process.env.NODE_ENV = 'test'
  process.env.MCP_REQUIRE_OAUTH = '0'
  process.env.MCP_SAMPLE_DATA = '1'
  delete process.env.SPINE_GATEWAY_URL
  const app = createMcpApp()
  const transport = new StreamableHTTPClientTransport(new URL('http://mcp.test/mcp'), {
    fetch: async (input, init) => app.request(new Request(input, init)),
  })
  const client = new Client({ name: 'independent-parity-client', version: '1.0.0' })
  try {
    await client.connect(transport)
    assert.equal(client.getServerVersion()?.name, 'spineworkspace-network')
    const listed = await client.listTools()
    assert.deepEqual(listed.tools, TOOLS)
    const called = await client.callTool({ name: 'get_active_context', arguments: {} })
    assert.equal(called.isError, undefined)
    assert(called.structuredContent && typeof called.structuredContent === 'object')
    assert.equal((called.structuredContent as { receipt: { evidence: string } }).receipt.evidence, 'sample')
  } finally {
    await client.close()
  }
})
