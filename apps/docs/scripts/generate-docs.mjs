import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const output = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'generated', 'docs.json')

function titleOf(markdown, fallback) {
  return markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || fallback
}

const documents = []
const adrDirectory = join(root, 'docs', 'canonical', 'adr')
for (const file of readdirSync(adrDirectory).filter(name => name.endsWith('.md')).sort()) {
  const body = readFileSync(join(adrDirectory, file), 'utf8')
  documents.push({ id: `adr/${file.replace(/\.md$/, '')}`, section: 'Architecture decisions', title: titleOf(body, file), body })
}

for (const [id, path, section, fallback] of [
  ['project-knowledge', 'docs/PROJECT_KNOWLEDGE.md', 'Product and architecture', 'Project knowledge'],
  ['repository-readme', 'README.md', 'Product and architecture', 'Repository README'],
]) {
  const body = readFileSync(join(root, path), 'utf8')
  documents.push({ id, section, title: titleOf(body, fallback), body })
}

mkdirSync(dirname(output), { recursive: true })
writeFileSync(output, `${JSON.stringify({ generatedFrom: 'repository-markdown', documents }, null, 2)}\n`)
console.log(JSON.stringify({ documents: documents.length, output: 'src/generated/docs.json' }))
