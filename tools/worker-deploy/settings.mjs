// Loads infra/deploy/workers.json and resolves the release-authority repository from the field it
// points at (config/infrastructure/estate.json → releaseAuthority). Nothing here hard-codes a
// repository, organisation or branch.

import { readFileSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { normalizeRepository } from './source.mjs'

export const SETTINGS_PATH = 'infra/deploy/workers.json'
const VERSION = 'spine-worker-deploys.v1'

export class SettingsError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SettingsError'
  }
}

function readJson(root, path) {
  try {
    return JSON.parse(readFileSync(join(root, path), 'utf8'))
  } catch (error) {
    throw new SettingsError(`${path}: ${error.code === 'ENOENT' ? 'missing' : error.message}`)
  }
}

export function validateSettings(settings) {
  const errors = []
  if (settings?.version !== VERSION) errors.push(`version must be ${VERSION}`)
  const authority = settings?.releaseAuthority
  if (!authority || typeof authority.file !== 'string' || typeof authority.field !== 'string') errors.push('releaseAuthority must name { file, field } in repository configuration')
  const snapshot = settings?.cloudflareAccountSnapshot
  if (typeof snapshot !== 'string' || !snapshot || isAbsolute(snapshot) || normalize(snapshot).startsWith('..')) errors.push('cloudflareAccountSnapshot must name the account snapshot in the repository')
  if (typeof settings?.remote !== 'string' || !settings.remote) errors.push('remote must be a git remote name')
  if (!Array.isArray(settings?.releaseBranches) || !settings.releaseBranches.length || settings.releaseBranches.some(branch => typeof branch !== 'string' || !branch)) errors.push('releaseBranches must list at least one branch')
  if (!Array.isArray(settings?.productionEnvironments) || !settings.productionEnvironments.length || settings.productionEnvironments.some(env => typeof env !== 'string' || !env)) errors.push('productionEnvironments must list the env block names that hold production Workers')
  const records = settings?.recordDirectory
  if (typeof records !== 'string' || !records || isAbsolute(records) || normalize(records).startsWith('..')) errors.push('recordDirectory must be a relative path inside the repository')
  if (!/^\d+\.\d+\.\d+$/.test(settings?.wrangler?.version ?? '')) errors.push('wrangler.version must be an exact version such as 4.76.0')
  const health = settings?.health ?? {}
  for (const key of ['attempts', 'intervalMs', 'timeoutMs']) if (!Number.isInteger(health[key]) || health[key] < 1) errors.push(`health.${key} must be a positive integer`)
  if (settings?.workers === null || typeof settings?.workers !== 'object' || Array.isArray(settings.workers)) errors.push('workers must be an object keyed by Worker name')
  for (const [worker, entry] of Object.entries(settings?.workers ?? {})) {
    if (!/^[a-z0-9_][a-z0-9-_]*$/.test(worker)) errors.push(`workers.${worker}: not a valid Worker name`)
    const probe = entry?.healthProbe
    if (probe === undefined) continue
    let url = null
    try { url = new URL(probe.url) } catch { /* reported below */ }
    if (!url || url.protocol !== 'https:') errors.push(`workers.${worker}.healthProbe.url must be an https URL`)
    if (url && (url.username || url.password)) errors.push(`workers.${worker}.healthProbe.url must not carry credentials`)
    if (probe.expectStatus !== undefined && !Number.isInteger(probe.expectStatus)) errors.push(`workers.${worker}.healthProbe.expectStatus must be an integer`)
    if (probe.expectBodyIncludes !== undefined && typeof probe.expectBodyIncludes !== 'string') errors.push(`workers.${worker}.healthProbe.expectBodyIncludes must be a string`)
  }
  return errors
}

// Resolve the release repository and Cloudflare account from repository configuration.
export function loadSettings(root) {
  const settings = readJson(root, SETTINGS_PATH)
  const errors = validateSettings(settings)
  if (errors.length) throw new SettingsError(`${SETTINGS_PATH}: ${errors.join('; ')}`)
  const source = readJson(root, settings.releaseAuthority.file)
  const declared = source?.[settings.releaseAuthority.field]
  const authority = normalizeRepository(declared)
  if (!authority) throw new SettingsError(`${settings.releaseAuthority.file} → ${settings.releaseAuthority.field} must name a repository (found ${JSON.stringify(declared)})`)
  const { accountId } = readJson(root, settings.cloudflareAccountSnapshot)
  if (!/^[a-f0-9]{32}$/i.test(accountId ?? '')) throw new SettingsError(`${settings.cloudflareAccountSnapshot}: accountId must be a Cloudflare account identifier`)
  return { settings, authority, accountId }
}
