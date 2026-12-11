// Enforces the bottom-to-top channels in config/channels.json: a package may depend only on its own
// channel or a lower one. Checks declared @spineworkspace/* dependencies and relative imports that
// reach into another package's folder. New upward dependencies fail; knownViolations may only shrink.
//   node tools/check-channels.mjs            check (exit 1 on a new violation or an unmapped package)
//   node tools/check-channels.mjs --report   print every upward dependency, grouped by channel
//   node tools/check-channels.mjs --write    record the current upward dependencies as knownViolations
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const configPath = join(root, 'config/channels.json')
const config = JSON.parse(readFileSync(configPath, 'utf8'))
const mode = process.argv.includes('--write') ? 'write' : process.argv.includes('--report') ? 'report' : 'check'

const channelOf = new Map()
for (const channel of config.channels) for (const member of channel.members) channelOf.set(member, channel.id)
const channelName = new Map(config.channels.map(channel => [channel.id, channel.name]))

const units = []
for (const group of ['packages', 'services', 'apps']) {
  for (const name of readdirSync(join(root, group))) {
    if (statSync(join(root, group, name)).isDirectory()) units.push(`${group}/${name}`)
  }
}
units.push('contracts')
const unmapped = units.filter(unit => !channelOf.has(unit))

const byPackageName = new Map()
for (const unit of units) {
  const manifest = join(root, unit, 'package.json')
  if (existsSync(manifest)) byPackageName.set(JSON.parse(readFileSync(manifest, 'utf8')).name, unit)
}

const edges = new Map()
const addEdge = (from, to, kind) => {
  if (from === to) return
  const key = `${from} -> ${to}`
  const edge = edges.get(key) ?? { from, to, kinds: new Set() }
  edge.kinds.add(kind)
  edges.set(key, edge)
}

const importPattern = /(?:from\s+|import\s*\(\s*|require\(\s*)['"](\.\.?\/[^'"]+)['"]/g
const walk = (dir, visit) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.turbo'].includes(entry.name)) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, visit)
    else if (/\.(ts|tsx|mts|mjs|js)$/.test(entry.name)) visit(path)
  }
}

for (const unit of units) {
  const manifest = join(root, unit, 'package.json')
  if (existsSync(manifest)) {
    const json = JSON.parse(readFileSync(manifest, 'utf8'))
    for (const dep of Object.keys({ ...json.dependencies, ...json.devDependencies })) {
      if (byPackageName.has(dep)) addEdge(unit, byPackageName.get(dep), 'declared')
    }
  }
  walk(join(root, unit), file => {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(importPattern)) {
      const target = relative(root, normalize(join(dirname(file), match[1]))).split('/')
      const targetUnit = target[0] === 'contracts' ? 'contracts' : ['packages', 'services', 'apps'].includes(target[0]) ? target.slice(0, 2).join('/') : null
      if (targetUnit && targetUnit !== unit) addEdge(unit, targetUnit, 'relative import')
    }
  })
}

const upward = [...edges.values()]
  .filter(edge => channelOf.has(edge.from) && channelOf.has(edge.to) && channelOf.get(edge.from) < channelOf.get(edge.to))
  .map(edge => `${edge.from} -> ${edge.to}`)
  .sort()

if (mode === 'write') {
  config.knownViolations = upward
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n')
  console.log(JSON.stringify({ recorded: upward.length }, null, 2))
  process.exit(0)
}

if (mode === 'report') {
  for (const channel of config.channels) {
    const own = [...edges.values()].filter(edge => channelOf.get(edge.from) === channel.id && channelOf.get(edge.to) > channel.id)
    if (!own.length) continue
    console.log(`\nChannel ${channel.id} · ${channel.name}`)
    for (const edge of own.sort((a, b) => `${a.from}${a.to}`.localeCompare(`${b.from}${b.to}`))) {
      console.log(`  ${edge.from} -> ${edge.to}  (channel ${channelOf.get(edge.to)} · ${channelName.get(channelOf.get(edge.to))}; ${[...edge.kinds].join(', ')})`)
    }
  }
}

const known = new Set(config.knownViolations)
const added = upward.filter(edge => !known.has(edge))
const resolved = config.knownViolations.filter(edge => !upward.includes(edge))
console.log(JSON.stringify({ channels: config.channels.length, units: units.length, unmapped, upward: upward.length, known: known.size, new: added, resolved }, null, 2))
if (unmapped.length || added.length) process.exit(1)
