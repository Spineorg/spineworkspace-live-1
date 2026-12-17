import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`

export function buildSkillsRegistry(rootDir = fileURLToPath(new URL('..', import.meta.url))) {
  const root = resolve(rootDir)
  const agentIndexPath = join(root, '.agents/skills/index.json')
  const agentIndexRaw = readFileSync(agentIndexPath, 'utf8')
  const agentIndex = JSON.parse(agentIndexRaw)

  const runtimeSrcDir = join(root, 'packages/skills/src')
  const runtimePacksDir = join(root, 'packages/skills/packs')
  const runtimeSkillDirs = readdirSync(runtimeSrcDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()

  const runtimeSkills = runtimeSkillDirs.map(id => {
    const relPath = `packages/skills/src/${id}/SKILL.md`
    const content = readFileSync(join(root, relPath), 'utf8')
    const frontmatter = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? ''
    const pack = frontmatter.match(/^\s*pack:\s*["']?([^\n"']+)["']?\s*$/m)?.[1]?.trim() ?? 'core'
    return {
      id,
      pack,
      path: relPath,
      checksum: sha256(content),
    }
  })

  const runtimePacks = readdirSync(runtimePacksDir)
    .filter(file => file.endsWith('.json'))
    .sort()
    .map(file => {
      const relPath = `packages/skills/packs/${file}`
      const raw = readFileSync(join(root, relPath), 'utf8')
      const parsed = JSON.parse(raw)
      return {
        id: file.replace(/\.json$/, ''),
        name: parsed.name,
        path: relPath,
        skills: [...(parsed.skills || [])],
        checksum: sha256(raw),
      }
    })

  const registry = {
    version: 'spine-skills-registry.v1',
    description:
      'Unified Spine Workspace Skills Registry bridging governed agent skills (.agents/skills) with runtime substrate skill modules and packs (@spineworkspace/skills). Declared and checksum-verified artifacts only.',
    observation: 'declared_only',
    sources: {
      governedAgentSkillsIndex: '.agents/skills/index.json',
      governedAgentSkillsChecksum: sha256(agentIndexRaw),
      runtimeSkillsPackage: 'packages/skills/package.json',
    },
    summary: {
      governedAgentSkills: agentIndex.skills.length,
      agentSkillBindings: agentIndex.skills.reduce((sum, skill) => sum + skill.agents.length, 0),
      runtimeSubstrateSkills: runtimeSkills.length,
      runtimeSkillPacks: runtimePacks.length,
      totalSkillsAcrossPlanes: agentIndex.skills.length + runtimeSkills.length,
    },
    governedAgentSkills: agentIndex.skills,
    runtimeSubstrateSkills: runtimeSkills,
    runtimeSkillPacks: runtimePacks,
  }

  return {
    relPath: 'config/skills/registry.json',
    content: JSON.stringify(registry, null, 2) + '\n',
    summary: registry.summary,
  }
}

export function syncSkillsRegistry(rootDir = fileURLToPath(new URL('..', import.meta.url)), options = {}) {
  const root = resolve(rootDir)
  const check = Boolean(options.check)
  const { relPath, content, summary } = buildSkillsRegistry(root)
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
  const result = syncSkillsRegistry(undefined, { check })
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exitCode = 1
}
