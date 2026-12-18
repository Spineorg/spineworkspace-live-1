import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  connectionObservation,
  connectorRegistry,
  lifecycle as connectorLifecycle,
} from '../packages/integrations/dist/index.js'
import {
  discoverConnectorObjectModels,
  providerBindings,
} from '../packages/mapping-studio/dist/index.js'

const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`

const STAGING_NON_DESTRUCTIVE_TOOLS = new Set(['store_in_spine', 'assign_twin', 'prepare_action'])
const DESTRUCTIVE_APPROVAL_TOOLS = new Set(['approve_action'])

function classifyToolAnnotations(toolName) {
  if (DESTRUCTIVE_APPROVAL_TOOLS.has(toolName)) {
    return { readOnlyHint: false, destructiveHint: true }
  }
  if (STAGING_NON_DESTRUCTIVE_TOOLS.has(toolName)) {
    return { readOnlyHint: false, destructiveHint: false }
  }
  return { readOnlyHint: true, destructiveHint: false }
}

export function buildConnectorArtifacts(rootDir = fileURLToPath(new URL('..', import.meta.url))) {
  const root = resolve(rootDir)
  const publicToolsPath = join(root, 'services/mcp-connector/contracts/public-tools.json')
  const publicToolsRaw = readFileSync(publicToolsPath, 'utf8')
  const publicTools = JSON.parse(publicToolsRaw)

  if (!Array.isArray(publicTools) || publicTools.length !== 29) {
    throw new Error(`Expected 29 ratified public MCP tools, found ${publicTools?.length}`)
  }

  const toolManifest = {
    version: 'spine-mcp-tool-manifest.v1',
    name: 'iw-spine-network',
    deprecated: false,
    contract: 'services/mcp-connector/contracts/public-tools.json',
    contractChecksum: sha256(publicToolsRaw),
    toolCount: publicTools.length,
    tools: publicTools.map(tool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: classifyToolAnnotations(tool.name),
    })),
  }
  const toolManifestRaw = JSON.stringify(toolManifest, null, 2) + '\n'

  const discoveredModels = discoverConnectorObjectModels()
  const modelsByProvider = new Map()
  for (const model of discoveredModels) {
    const list = modelsByProvider.get(model.providerId) || []
    list.push({
      resourceType: model.resourceType,
      state: model.state,
      providerSchemaReadback: model.providerSchemaReadback,
      fieldCount: model.fields.length,
    })
    modelsByProvider.set(model.providerId, list)
  }

  const bindingsByProvider = new Map()
  for (const binding of providerBindings) {
    const list = bindingsByProvider.get(binding.providerId) || []
    list.push({
      resourceType: binding.resourceType,
      canonicalObject: binding.canonicalObject,
      fieldMappingCount: binding.fieldMappings?.length ?? 0,
    })
    bindingsByProvider.set(binding.providerId, list)
  }

  const connectors = connectorRegistry
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(def => {
      const obs = connectionObservation(def.id)
      const bindings = bindingsByProvider.get(def.id) || []
      const models = modelsByProvider.get(def.id) || []
      return {
        id: def.id,
        name: def.name,
        category: def.category,
        routes: [...def.routes],
        custody: def.custody,
        setupMode: def.setupMode,
        mappingCoverage: {
          hasProviderBindings: bindings.length > 0,
          providerBindingCount: bindings.length,
          discoveredModelCount: models.length,
        },
        observation: {
          state: obs.state,
          health: obs.health,
          authorization: obs.authorization,
          execution: obs.execution,
        },
      }
    })

  const mappingOnlyProviders = [...new Set([...bindingsByProvider.keys(), ...modelsByProvider.keys()])]
    .filter(providerId => !connectorRegistry.some(def => def.id === providerId))
    .sort()
    .map(providerId => ({
      providerId,
      providerBindings: bindingsByProvider.get(providerId) || [],
      discoveredModels: modelsByProvider.get(providerId) || [],
      bound: (bindingsByProvider.get(providerId) || []).length > 0,
      observation: 'not_observed',
    }))

  const registry = {
    version: 'spine-connectors-registry.v1',
    description:
      'Canonical Spine Workspace connector registry reconciling governed connector definitions (@spineworkspace/integrations), L1/L2 provider bindings (@spineworkspace/mapping-studio), and the ratified 29-tool public MCP manifest. Declared configuration only; no live OAuth grant, provider health, or readback is implied.',
    observation: 'declared_only',
    lifecycleStages: [...connectorLifecycle],
    sources: {
      integrationsRegistry: 'packages/integrations/src/index.ts',
      connectorsPackage: 'packages/connectors/src/index.ts',
      mappingStudio: 'packages/mapping-studio/src/index.ts',
      toolManifest: 'services/mcp-connector/tool-manifest.json',
      toolManifestChecksum: sha256(toolManifestRaw),
    },
    summary: {
      governedConnectors: connectors.length,
      mappingOnlyProviders: mappingOnlyProviders.length,
      providerBindingsTotal: providerBindings.length,
      discoveredObjectModelsTotal: discoveredModels.length,
      liveConnectionsObserved: 0,
      rovoBound: (bindingsByProvider.get('rovo') || []).length > 0,
    },
    connectors,
    mappingOnlyProviders,
  }
  const registryRaw = JSON.stringify(registry, null, 2) + '\n'

  const files = new Map([
    ['services/mcp-connector/tool-manifest.json', toolManifestRaw],
    ['config/connectors/registry.json', registryRaw],
  ])

  return {
    files,
    summary: {
      ...registry.summary,
      toolManifestCount: toolManifest.toolCount,
    },
  }
}

export function syncConnectorsRegistry(rootDir = fileURLToPath(new URL('..', import.meta.url)), options = {}) {
  const root = resolve(rootDir)
  const check = Boolean(options.check)
  const { files, summary } = buildConnectorArtifacts(root)
  const drifted = []

  for (const [relPath, expected] of files.entries()) {
    const absPath = join(root, relPath)
    if (check) {
      if (!existsSync(absPath) || readFileSync(absPath, 'utf8') !== expected) {
        drifted.push(relPath)
      }
    } else {
      mkdirSync(dirname(absPath), { recursive: true })
      writeFileSync(absPath, expected, 'utf8')
    }
  }

  return {
    ok: drifted.length === 0,
    checked: check,
    drifted,
    summary,
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  const check = process.argv.includes('--check')
  const result = syncConnectorsRegistry(undefined, { check })
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exitCode = 1
}
