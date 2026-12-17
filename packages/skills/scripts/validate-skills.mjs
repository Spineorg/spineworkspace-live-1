import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const manifest = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'))
const srcDir = join(pkgRoot, 'src')
const packsDir = join(pkgRoot, 'packs')

const errors = []
const skillDirs = readdirSync(srcDir, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort()

const validatedSkills = []
for (const id of skillDirs) {
  const skillPath = join(srcDir, id, 'SKILL.md')
  if (!existsSync(skillPath)) {
    errors.push(`Missing SKILL.md for runtime skill: ${id}`)
    continue
  }
  const content = readFileSync(skillPath, 'utf8')
  const frontmatter = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)
  if (!frontmatter) {
    errors.push(`Invalid frontmatter in src/${id}/SKILL.md`)
    continue
  }
  const name = frontmatter[1].match(/^name:\s*["']?([^\n"']+)["']?\s*$/m)?.[1]?.trim()
  if (name !== id) {
    errors.push(`Skill frontmatter name (${name}) does not match directory (${id})`)
  }
  const exportKey = `./${id}`
  if (!manifest.exports?.[exportKey]) {
    errors.push(`Missing package.json export "${exportKey}" for src/${id}/SKILL.md`)
  }
  validatedSkills.push(id)
}

const knownSkills = new Set(validatedSkills)
const packFiles = readdirSync(packsDir).filter(file => file.endsWith('.json')).sort()
const packs = []
for (const file of packFiles) {
  const pack = JSON.parse(readFileSync(join(packsDir, file), 'utf8'))
  for (const skillId of pack.skills || []) {
    if (!knownSkills.has(skillId)) {
      errors.push(`Pack packs/${file} references unknown skill: ${skillId}`)
    }
  }
  packs.push({ file: `packs/${file}`, name: pack.name, skills: (pack.skills || []).length })
}

const result = {
  ok: errors.length === 0,
  skills: validatedSkills.length,
  packs,
  errors,
}
console.log(JSON.stringify(result, null, 2))
if (!result.ok) process.exitCode = 1
