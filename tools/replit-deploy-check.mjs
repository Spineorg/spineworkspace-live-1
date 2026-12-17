import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateReplitConfig } from './replit-config.mjs'

const root = new URL('..', import.meta.url).pathname
const required = ['.replit', 'replit.md', '.agents/skills/spine-workspace/SKILL.md', 'packages/database/migrations/0003_living_memory.sql', 'packages/database/migrations/0003_living_memory_pg.sql', 'packages/database/migrations/0004_governed_execution.sql', 'packages/database/migrations/0004_governed_execution_pg.sql', 'packages/database/migrations/replit/meta/_journal.json']

const productionDestinationKeys = ['VITE_PLATFORM_APP_URL', 'VITE_WORKSPACE_APP_URL']
const textAssetExtensions = new Set(['.css', '.html', '.js', '.json', '.map', '.mjs', '.svg', '.txt', '.webmanifest', '.xml'])

function textAssetsIn(directory) {
  const assets = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) assets.push(...textAssetsIn(path))
    else if (entry.isFile() && textAssetExtensions.has(extname(entry.name))) {
      assets.push({ path, content: readFileSync(path, 'utf8') })
    }
  }
  return assets
}

function hasCredentialedHttpsUrl(content) {
  for (const match of content.matchAll(/https:\/\/[^\s"'`<>\\]+/gi)) {
    try {
      const url = new URL(match[0])
      if (url.protocol === 'https:' && (url.username || url.password)) return true
    } catch {
      // Ignore malformed URL-like text; the destination checks validate configured URLs.
    }
  }
  return false
}

export function validateMarketingBuild(marketingDistPath, destinations) {
  if (!existsSync(marketingDistPath)) throw new Error(`Marketing production bundle is missing: ${marketingDistPath}`)

  const assets = textAssetsIn(marketingDistPath)
  if (!assets.some(asset => extname(asset.path) === '.js')) {
    throw new Error(`Marketing production bundle has no JavaScript assets: ${marketingDistPath}`)
  }
  if (assets.some(asset => hasCredentialedHttpsUrl(asset.content))) {
    throw new Error('Marketing production assets must not contain HTTPS URLs with credentials')
  }

  for (const key of productionDestinationKeys) {
    const destination = destinations[key]
    const serializedDestination = JSON.stringify(destination)
    if (!assets.some(asset => asset.content.includes(serializedDestination))) {
      throw new Error(
        `Marketing production assets do not contain the release destination for ${key}. ` +
        `Rebuild Marketing with ${key} set to the same value used for release.`,
      )
    }
  }
}

export function runReplitDeployCheck({
  rootPath = root,
  env = process.env,
  marketingDistPath = join(rootPath, 'apps/marketing/dist'),
} = {}) {
  const readFromRoot = path => readFileSync(join(rootPath, path), 'utf8')
  for (const path of required) {
    if (!existsSync(join(rootPath, path))) throw new Error(`Missing Replit setup artifact: ${path}`)
  }
  const { externalPorts } = validateReplitConfig(readFromRoot('.replit'))
  const destinations = {}
  const normalizedDestinations = {}

  for (const key of productionDestinationKeys) {
    const value = env[key]?.trim()
    if (!value) throw new Error(`Missing production app destination: ${key}`)
    let url
    try {
      url = new URL(value)
    } catch {
      throw new Error(`Production app destination must be a valid HTTPS URL: ${key}`)
    }
    if (url.protocol !== 'https:') throw new Error(`Production app destination must be a valid HTTPS URL: ${key}`)
    if (url.username || url.password) {
      throw new Error(`Production app destination must not include URL credentials: ${key}`)
    }
    destinations[key] = value
    normalizedDestinations[key] = url.href
  }

  if (normalizedDestinations.VITE_PLATFORM_APP_URL === normalizedDestinations.VITE_WORKSPACE_APP_URL) {
    throw new Error(
      'Platform and Workspace production destinations must be different URLs: ' +
      'VITE_PLATFORM_APP_URL and VITE_WORKSPACE_APP_URL resolve to the same destination.',
    )
  }

  if (!existsSync(join(rootPath, 'apps/platform/dist/public/index.html'))) {
    throw new Error('Platform production bundle is missing')
  }
  validateMarketingBuild(marketingDistPath, destinations)
  return {
    state: 'configuration_validated',
    externalPorts,
    productionMigration: 'approval_required',
    deploymentComplete: false,
    reconciled: false,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    console.log(JSON.stringify(runReplitDeployCheck(), null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
