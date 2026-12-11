import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentRegistry } from '../packages/agents/dist/index.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const skillsRoot = join(root, '.agents/skills')
const indexPath = join(skillsRoot, 'index.json')
const check = process.argv.includes('--check')
const fail = message => { throw new Error(message) }
const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`

const agentIds = agentRegistry.map(agent => agent.id)
if (new Set(agentIds).size !== agentIds.length) fail('Duplicate agent IDs in the registry')
for (const agent of agentRegistry) {
  if (!agent.skills?.length) fail(`Agent has no skill binding: ${agent.id}`)
  if (new Set(agent.skills).size !== agent.skills.length) fail(`Duplicate skill binding: ${agent.id}`)
}

const skills = readdirSync(skillsRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort()
  .map(id => {
    const directory = join(skillsRoot, id)
    const skillPath = join(directory, 'SKILL.md')
    if (!existsSync(skillPath)) fail(`Missing SKILL.md: ${id}`)
    const content = readFileSync(skillPath, 'utf8')
    const frontmatter = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
    if (!frontmatter) fail(`Invalid frontmatter: ${id}`)
    const name = frontmatter[1].match(/^name:\s*["']?([^\n"']+)["']?\s*$/m)?.[1]?.trim()
    const description = frontmatter[1].match(/^description:\s*["']?([^\n]+?)["']?\s*$/m)?.[1]?.trim()
    if (name !== id) fail(`Skill name does not match directory: ${id}`)
    if (!description || description.includes('TODO')) fail(`Incomplete skill description: ${id}`)
    if (content.includes('TODO')) fail(`Unresolved TODO in skill: ${id}`)
    for (const match of content.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1]
      if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue
      if (!existsSync(resolve(dirname(skillPath), target))) fail(`Broken skill reference: ${id} → ${target}`)
    }
    const agents = agentRegistry.filter(agent => agent.skills.includes(id)).map(agent => agent.id).sort()
    if (!agents.length) fail(`Skill is not bound to an agent: ${id}`)
    return {
      id,
      path: `.agents/skills/${id}/SKILL.md`,
      description,
      checksum: digest(content),
      agents,
    }
  })

const knownSkills = new Set(skills.map(skill => skill.id))
for (const agent of agentRegistry) {
  for (const skill of agent.skills) {
    if (!knownSkills.has(skill)) fail(`Agent ${agent.id} references unknown skill: ${skill}`)
  }
}

const expected = JSON.stringify({ version: 'spine-skills.v1', skills }, null, 2) + '\n'
if (check) {
  if (!existsSync(indexPath)) fail('Skill index is missing; run node tools/sync-skills.mjs')
  if (readFileSync(indexPath, 'utf8') !== expected) fail('Skill index drift; run node tools/sync-skills.mjs')
} else {
  writeFileSync(indexPath, expected)
}

console.log(JSON.stringify({
  checked: check,
  index: relative(root, indexPath),
  skills: skills.length,
  agents: agentRegistry.length,
  bindings: skills.reduce((total, skill) => total + skill.agents.length, 0),
}, null, 2))
