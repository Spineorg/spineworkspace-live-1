import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SPINE_NETWORK_ENV = {
  SPINEWORKSPACE_MCP_URL: 'https://mcp.spineworkspace.com',
  SPINEWORKSPACE_TENANT_ID: '${SPINEWORKSPACE_TENANT_ID}',
  SPINEWORKSPACE_ORGANIZATION_ID: '${SPINEWORKSPACE_ORGANIZATION_ID}',
  SPINEWORKSPACE_CLIENT_ID: '${SPINEWORKSPACE_CLIENT_ID}',
  SPINEWORKSPACE_ACCOUNT_ID: '${SPINEWORKSPACE_ACCOUNT_ID}',
}

function projectServerEntry(server, override, format) {
  const isSpineEdge = server.id === 'iw-spine'
  const key = isSpineEdge ? 'spinenetworkMCP' : server.id
  const transport = server.transport || (server.command ? 'stdio' : 'http')

  if (transport === 'stdio') {
    const args = override?.args ?? server.args ?? []
    const base = { command: server.command, args }
    if (override?.env !== null && server.env) {
      base.env = server.env
    }
    if (format === 'opencode') {
      return [key, { type: 'local', command: [server.command, ...args], enabled: true }]
    }
    return [key, base]
  }

  const endpoint = isSpineEdge ? 'https://mcp.spineworkspace.com/mcp' : server.endpoint
  if (format === 'opencode') {
    return [
      key,
      {
        type: 'remote',
        url: endpoint,
        ...(isSpineEdge ? { environment: SPINE_NETWORK_ENV } : {}),
        enabled: true,
      },
    ]
  }

  const entry = {
    type: 'http',
    url: endpoint,
  }
  if (isSpineEdge) {
    entry.env = SPINE_NETWORK_ENV
  } else if (override?.headers !== null && server.headers) {
    const safeHeaders = Object.fromEntries(
      Object.entries(server.headers).filter(([, v]) => !String(v).includes('DESCOPE_HOST_KEY')),
    )
    if (Object.keys(safeHeaders).length > 0) entry.headers = safeHeaders
  }
  return [key, entry]
}

export function renderAgentClientConfigs(rootDir = fileURLToPath(new URL('../..', import.meta.url))) {
  const root = resolve(rootDir)
  const clientsConfig = JSON.parse(readFileSync(join(root, 'config/capabilities/agent-clients.json'), 'utf8'))
  const profile = JSON.parse(readFileSync(join(root, clientsConfig.profile), 'utf8'))
  const registry = JSON.parse(readFileSync(join(root, clientsConfig.registry), 'utf8'))

  const serverById = new Map(registry.servers.map(server => [server.id, server]))
  const eligibleStates = new Set(clientsConfig.eligibleStates || ['available', 'configured', 'authenticated'])
  const overrides = clientsConfig.overrides || {}

  const rendered = []
  const errors = []

  for (const client of clientsConfig.clients) {
    const disabled = new Set(client.disabled || [])
    const requestedIds = [...new Set([...(profile.always_loaded || []), ...(client.extra || [])])]
      .filter(id => !disabled.has(id))

    const entries = {}
    for (const id of requestedIds) {
      const server = serverById.get(id)
      if (!server) {
        errors.push(`Client ${client.id} references unknown server "${id}" in ${clientsConfig.registry}`)
        continue
      }
      if (!eligibleStates.has(server.state)) continue
      const [key, config] = projectServerEntry(server, overrides[id], client.format)
      entries[key] = config
    }

    let document
    if (client.format === 'vscode') {
      document = { servers: entries }
    } else if (client.format === 'opencode') {
      document = { mcp: entries }
    } else {
      document = { mcpServers: entries }
    }

    rendered.push({
      id: client.id,
      targetFile: client.file,
      outFile: `plugins/agent-clients/${client.id}.json`,
      format: client.format,
      serverCount: Object.keys(entries).length,
      content: JSON.stringify(document, null, 2) + '\n',
    })
  }

  return { ok: errors.length === 0, errors, rendered }
}

export function syncAgentClientConfigs(rootDir = fileURLToPath(new URL('../..', import.meta.url)), options = {}) {
  const root = resolve(rootDir)
  const check = Boolean(options.check)
  const writeClientPaths = Boolean(options.writeClientPaths)
  const { ok, errors, rendered } = renderAgentClientConfigs(root)
  const drifted = []

  for (const item of rendered) {
    const relOut = writeClientPaths ? item.targetFile : item.outFile
    const absOut = join(root, relOut)
    if (check) {
      if (!existsSync(absOut) || readFileSync(absOut, 'utf8') !== item.content) {
        drifted.push(relOut)
      }
    } else {
      mkdirSync(dirname(absOut), { recursive: true })
      writeFileSync(absOut, item.content, 'utf8')
    }
  }

  return {
    ok: ok && drifted.length === 0,
    checked: check,
    errors,
    drifted,
    clients: rendered.map(({ id, outFile, targetFile, serverCount }) => ({ id, outFile, targetFile, serverCount })),
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  const check = process.argv.includes('--check')
  const writeClientPaths = process.argv.includes('--write-client-paths')
  const result = syncAgentClientConfigs(undefined, { check, writeClientPaths })
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) {
    process.exitCode = 1
  }
}
