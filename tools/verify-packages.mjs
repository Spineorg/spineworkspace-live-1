import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const CANONICAL_REPO_URL = 'git+https://github.com/Spineorg/spineworkspace-live-1.git'
const CANONICAL_REGISTRY = 'https://registry.npmjs.org/'
const CANONICAL_SERVER_REPO_URL = 'https://github.com/Spineorg/spineworkspace-live-1'

function walkFiles(directory) {
  if (!existsSync(directory)) return []
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(fullPath))
    else files.push(fullPath)
  }
  return files
}

function collectExportTargets(exportsField) {
  if (!exportsField) return []
  if (typeof exportsField === 'string') return [exportsField]
  const targets = []
  for (const value of Object.values(exportsField)) {
    if (typeof value === 'string') targets.push(value)
    else if (value && typeof value === 'object') targets.push(...collectExportTargets(value))
  }
  return targets
}

function collectBinTargets(binField) {
  if (!binField) return []
  if (typeof binField === 'string') return [binField]
  return Object.values(binField).filter(value => typeof value === 'string')
}

export function verifyPublishablePackages(rootDir = fileURLToPath(new URL('..', import.meta.url)), options = {}) {
  const checkDist = options.checkDist !== false
  const root = resolve(rootDir)
  const errors = []
  const publicPackages = []

  for (const group of ['apps', 'services', 'packages']) {
    const groupDir = join(root, group)
    if (!existsSync(groupDir)) continue
    for (const entry of readdirSync(groupDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      const pkgDir = join(groupDir, entry.name)
      const manifestPath = join(pkgDir, 'package.json')
      if (!existsSync(manifestPath)) continue

      const relDir = `${group}/${entry.name}`
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

      if (group === 'apps' || group === 'services') {
        if (manifest.private !== true) {
          errors.push(`${relDir} (${manifest.name}) must set "private": true so pnpm -r publish never publishes internal ${group}`)
        }
        continue
      }

      if (manifest.private === true) continue

      const pkgErrors = []
      if (manifest.publishConfig?.access !== 'public') {
        pkgErrors.push(`publishConfig.access must be "public" (got ${JSON.stringify(manifest.publishConfig?.access)})`)
      }
      if (manifest.publishConfig?.registry !== CANONICAL_REGISTRY) {
        pkgErrors.push(`publishConfig.registry must be "${CANONICAL_REGISTRY}"`)
      }
      if (manifest.repository?.url !== CANONICAL_REPO_URL) {
        pkgErrors.push(`repository.url must be "${CANONICAL_REPO_URL}" (got ${JSON.stringify(manifest.repository?.url)})`)
      }
      if (!Array.isArray(manifest.files) || !manifest.files.includes('dist')) {
        pkgErrors.push('files array must explicitly include "dist"')
      }

      const runtimeDeps = { ...(manifest.dependencies || {}), ...(manifest.peerDependencies || {}) }
      for (const [dep, spec] of Object.entries(runtimeDeps)) {
        if (String(spec).startsWith('workspace:')) {
          pkgErrors.push(`runtime dependency ${dep} uses unpublished workspace protocol (${spec})`)
        }
      }

      const exportsField = manifest.publishConfig?.exports || manifest.exports
      const exportTargets = collectExportTargets(exportsField)
      const binTargets = collectBinTargets(manifest.bin)
      if (checkDist) {
        const distDir = join(pkgDir, 'dist')
        if (!existsSync(distDir)) {
          pkgErrors.push('missing dist/ directory (run package build first)')
        } else {
          for (const target of [...exportTargets, ...binTargets]) {
            if (!existsSync(resolve(pkgDir, target))) {
              pkgErrors.push(`missing built export/bin target: ${target}`)
            }
          }
          const declared = new Set(Object.keys(runtimeDeps))
          const undeclared = new Set()
          for (const file of walkFiles(distDir)) {
            const content = readFileSync(file, 'utf8')
            for (const match of content.matchAll(/(?:from|import)\s*["']([^"']+)["']|require\(["']([^"']+)["']\)/g)) {
              const specifier = match[1] || match[2]
              if (!specifier || specifier.startsWith('.') || specifier.startsWith('node:')) continue
              const pkgName = specifier.startsWith('@')
                ? specifier.split('/').slice(0, 2).join('/')
                : specifier.split('/')[0]
              if (!declared.has(pkgName)) undeclared.add(`${extname(file)}:${pkgName}`)
            }
          }
          if (undeclared.size > 0) {
            pkgErrors.push(`undeclared dist imports: ${[...undeclared].sort().join(', ')}`)
          }
        }
      }

      if (pkgErrors.length > 0) {
        for (const msg of pkgErrors) errors.push(`${relDir} (${manifest.name}): ${msg}`)
      }

      publicPackages.push({
        dir: relDir,
        name: manifest.name,
        version: manifest.version,
        access: manifest.publishConfig?.access || null,
        registry: manifest.publishConfig?.registry || null,
        exportsCount: exportTargets.length,
      })
    }
  }

  const serverJsonPath = join(root, 'packages/spine-network/server.json')
  if (existsSync(serverJsonPath)) {
    const serverJson = JSON.parse(readFileSync(serverJsonPath, 'utf8'))
    if (serverJson.repository?.url !== CANONICAL_SERVER_REPO_URL || serverJson.repository?.source !== 'github') {
      errors.push(`packages/spine-network/server.json repository must point to ${CANONICAL_SERVER_REPO_URL} with source "github"`)
    }
  }

  return {
    ok: errors.length === 0,
    publicPackages,
    errors,
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  const checkDist = !process.argv.includes('--skip-dist')
  const result = verifyPublishablePackages(undefined, { checkDist })
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) {
    process.exitCode = 1
  }
}
