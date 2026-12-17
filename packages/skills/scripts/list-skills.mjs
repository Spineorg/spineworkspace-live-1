import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const srcDir = join(pkgRoot, 'src')
const packsDir = join(pkgRoot, 'packs')

const skills = readdirSync(srcDir, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort()
  .map(id => {
    const content = readFileSync(join(srcDir, id, 'SKILL.md'), 'utf8')
    const frontmatter = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? ''
    const pack = frontmatter.match(/^\s*pack:\s*["']?([^\n"']+)["']?\s*$/m)?.[1]?.trim() ?? 'core'
    return { id, pack, path: `packages/skills/src/${id}/SKILL.md` }
  })

const packs = readdirSync(packsDir)
  .filter(file => file.endsWith('.json'))
  .sort()
  .map(file => {
    const pack = JSON.parse(readFileSync(join(packsDir, file), 'utf8'))
    return { id: file.replace(/\.json$/, ''), name: pack.name, skills: pack.skills || [] }
  })

console.log(JSON.stringify({ skills, packs }, null, 2))
