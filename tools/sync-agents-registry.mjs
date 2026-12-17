import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AGENT_DOMAIN_SCOPES,
  agentRegistry,
  publicToolNames,
} from '../packages/agents/dist/index.js'

const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`

export function buildAgentsRegistry(rootDir = fileURLToPath(new URL('..', import.meta.url))) {
  const root = resolve(rootDir)
  const skillsIndexPath = join(root, '.agents/skills/index.json')
  const skillsIndex = JSON.parse(readFileSync(skillsIndexPath, 'utf8'))
  const knownSkills = new Set(skillsIndex.skills.map(skill => skill.id))
  const publicTools = new Set(publicToolNames)

  const errors = []
  const agents = agentRegistry.map(agent => {
    const domainScopes = AGENT_DOMAIN_SCOPES[agent.id] || []
    if (domainScopes.length === 0) errors.push(`Agent missing domain scopes: ${agent.id}`)
    if (agent.allowedTools.includes('approve_action')) errors.push(`Agent may not self-approve: ${agent.id}`)
    for (const tool of agent.allowedTools) {
      if (!publicTools.has(tool)) errors.push(`Agent ${agent.id} references non-ratified tool: ${tool}`)
    }
    for (const skill of agent.skills) {
      if (!knownSkills.has(skill)) errors.push(`Agent ${agent.id} references unknown skill: ${skill}`)
    }
    return {
      id: agent.id,
      name: agent.name,
      family: agent.family,
      runtime: 'typescript-governed-agent',
      autonomy: agent.autonomy,
      maxAutonomy: agent.maxAutonomy,
      selfApprovalAllowed: false,
      domainScopes: [...domainScopes],
      allowedTools: [...agent.allowedTools],
      routes: [...agent.routes],
      operations: [...agent.operations],
      skills: [...agent.skills],
      observation: 'declared_only',
    }
  })

  if (errors.length > 0) {
    throw new Error(`Canonical agent registry validation failed:\n${errors.join('\n')}`)
  }

  const spineGuideManifest = readFileSync(join(root, 'services/spine-guide/service.json'), 'utf8')
  const externalAgents = [
    {
      id: 'spine-guide',
      name: 'Spine Guide (Engineering Delivery Copilot)',
      family: 'platform',
      runtime: 'python-adk',
      servicePath: 'services/spine-guide',
      manifestChecksum: sha256(spineGuideManifest),
      autonomy: 'read',
      maxAutonomy: 'propose',
      selfApprovalAllowed: false,
      observation: 'declared_only',
    },
  ]

  const families = {
    coordinator: agents.filter(agent => agent.family === 'coordinator').length,
    domain: agents.filter(agent => agent.family === 'domain').length,
    platform: agents.filter(agent => agent.family === 'platform').length,
  }

  const registry = {
    version: 'spine-agents-registry.v1',
    description:
      'Canonical Spine Workspace Agent Registry uniting the 12 governed TypeScript agents (@spineworkspace/agents), Twin delegation scopes, 39 skill bindings, ratified 29-tool MCP boundaries, and the Python ADK Delivery Copilot. Declared and build-verified configuration only; live provider sessions are not implied.',
    observation: 'declared_only',
    sources: {
      canonicalRegistry: 'packages/agents/src/registry.ts',
      delegationModule: 'packages/agents/src/delegation.ts',
      skillsIndex: '.agents/skills/index.json',
      publicToolsContract: 'services/mcp-connector/contracts/public-tools.json',
      runtimeServices: [
        'services/agent-registry/src/index.ts',
        'services/twin-orchestrator/src/index.ts',
        'services/iw-agent-runtime/src/index.ts',
        'services/spine-guide/app/agent.py',
      ],
    },
    invariants: {
      singleRegistryAuthority: true,
      ratifiedPublicToolCount: publicToolNames.length,
      selfApprovalBlocked: true,
      agentOutputIsProposalNotCanonicalTruth: true,
      twinCoordinatesCrossDomainDelegation: true,
    },
    summary: {
      canonicalAgents: agents.length,
      families,
      totalSkillBindings: agents.reduce((sum, agent) => sum + agent.skills.length, 0),
      externalRuntimeAgents: externalAgents.length,
    },
    agents,
    externalRuntimeAgents: externalAgents,
  }

  return {
    relPath: 'config/agents/registry.json',
    content: JSON.stringify(registry, null, 2) + '\n',
    summary: registry.summary,
  }
}

export function syncAgentsRegistry(rootDir = fileURLToPath(new URL('..', import.meta.url)), options = {}) {
  const root = resolve(rootDir)
  const check = Boolean(options.check)
  const { relPath, content, summary } = buildAgentsRegistry(root)
  const absPath = join(root, relPath)
  const drifted = []

  if (check) {
    if (!existsSync(absPath) || readFileSync(absPath, 'utf8') !== content) {
      drifted.push(relPath)
    }
  } else {
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, content, 'utf8')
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
  const result = syncAgentsRegistry(undefined, { check })
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exitCode = 1
}
