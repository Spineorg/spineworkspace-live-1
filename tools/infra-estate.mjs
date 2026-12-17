import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = new URL('..', import.meta.url).pathname
const estatePath = 'config/infrastructure/estate.json'
const decisionRecord = 'docs/canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md'
const allowedTargets = new Set(['cloudflare', 'cloudflare-pages', 'netlify', 'replit', 'lovable', 'local', 'docker'])
const allowedPortability = new Set(['worker_configured', 'adapter_required', 'library', 'migration_only', 'python_service'])

export function validateEstate(base = root) {
  const errors = []
  if (!existsSync(join(base, estatePath))) return { errors: [`missing ${estatePath}`] }
  const estate = JSON.parse(readFileSync(join(base, estatePath), 'utf8'))

  if (estate.version !== 'spine-infrastructure-estate.v1') errors.push('unexpected estate version')
  if (estate.state !== 'declared') errors.push('estate must stay declared; observation belongs in release evidence')
  if (estate.primaryRuntime !== 'cloudflare') errors.push('primaryRuntime must be cloudflare')
  if (!String(estate.releaseAuthority ?? '').startsWith('github:Spineorg/')) errors.push('releaseAuthority must be a Spineorg GitHub repository')
  if (!estate.decisionRecord || !existsSync(join(base, estate.decisionRecord))) errors.push('decision record is missing')
  if (estate.decisionRecord !== decisionRecord) errors.push(`decisionRecord must be ${decisionRecord}`)

  const seen = new Set()
  const checkPath = (entry, kind) => {
    if (!entry.path) { errors.push(`${kind} entry missing path`); return }
    if (seen.has(entry.path)) errors.push(`duplicate path ${entry.path}`)
    seen.add(entry.path)
    if (!existsSync(join(base, entry.path))) errors.push(`${kind} path does not exist: ${entry.path}`)
  }

  for (const application of estate.applications ?? []) {
    checkPath(application, 'application')
    for (const target of application.targets ?? []) if (!allowedTargets.has(target)) errors.push(`unknown target ${target} on ${application.path}`)
  }
  for (const app of estate.supplementaryApps ?? []) {
    checkPath(app, 'supplementary app')
    for (const target of app.targets ?? []) if (!allowedTargets.has(target)) errors.push(`unknown target ${target} on ${app.path}`)
  }
  for (const surface of estate.portableSurfaces ?? []) {
    checkPath(surface, 'portable surface')
    for (const target of surface.targets ?? []) if (!allowedTargets.has(target)) errors.push(`unknown target ${target} on ${surface.path}`)
  }
  for (const service of estate.services ?? []) {
    checkPath(service, 'service')
    if (!allowedPortability.has(service.portability)) errors.push(`unknown portability ${service.portability} on ${service.path}`)
    if (service.workerConfig && !existsSync(join(base, service.workerConfig))) errors.push(`worker config missing for ${service.path}: ${service.workerConfig}`)
    if (service.portability === 'worker_configured' && !service.workerConfig) errors.push(`worker_configured without workerConfig: ${service.path}`)
    if (service.portability !== 'worker_configured' && service.workerConfig) errors.push(`workerConfig declared on non-worker service: ${service.path}`)
  }

  for (const repository of estate.repositories ?? []) {
    if (!/^github:Spineorg\/[A-Za-z0-9._-]+$/.test(repository.url ?? '')) errors.push(`repository must be a Spineorg GitHub URL: ${repository.url}`)
    if (!['private', 'public'].includes(repository.visibility)) errors.push(`repository visibility invalid: ${repository.id}`)
  }

  const appDirs = readdirSync(join(base, 'apps'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => `apps/${entry.name}`)
  const serviceDirs = readdirSync(join(base, 'services'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => `services/${entry.name}`)
  for (const dir of [...appDirs, ...serviceDirs]) if (!seen.has(dir)) errors.push(`unlisted estate path: ${dir}`)

  const gaps = estate.gaps ?? []
  for (const service of estate.services ?? []) {
    if (service.portability === 'adapter_required' && !gaps.some(gap => gap.includes(service.path) || gap.includes(service.path.split('/')[1]))) {
      errors.push(`adapter gap not documented: ${service.path}`)
    }
  }

  return {
    errors,
    summary: {
      applications: (estate.applications ?? []).length,
      portableSurfaces: (estate.portableSurfaces ?? []).length,
      supplementaryApps: (estate.supplementaryApps ?? []).length,
      services: (estate.services ?? []).length,
      repositories: (estate.repositories ?? []).length,
      workerConfigured: (estate.services ?? []).filter(service => service.portability === 'worker_configured').length,
      adaptersRequired: (estate.services ?? []).filter(service => service.portability === 'adapter_required').length,
    },
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = validateEstate()
  if (result.errors.length) {
    console.error(JSON.stringify({ state: 'invalid', errors: result.errors }, null, 2))
    process.exitCode = 1
  } else {
    console.log(JSON.stringify({ state: 'declared', ...result.summary }, null, 2))
  }
}
