// Traceable Worker deploys: plan, guard, upload, deploy, read back, probe, and roll back.
//
// Flow for `deploy` (ADR-2026-12-18-04):
//   1. Resolve the Worker from the Wrangler config and refuse configuration hazards.
//   2. Refuse a dirty tree, a commit that is not on the claimed remote branch, or an origin that is not
//      the release-authority repository.
//   3. Read the live deployment, custom domains, routes, bindings, Durable Object migration tag and
//      cron triggers; refuse changes the versioned flow would make silently.
//   4. `wrangler deploy --dry-run --outdir <tmp>`, and check that wrangler resolves the same Worker.
//   5. Write the release record with the current deployment, then `wrangler versions upload` with the
//      short commit as tag and repository, branch and full commit in the message.
//   6. `wrangler versions deploy <new>@100%`, read the deployment back, run the declared health probe.
//   7. On any failure after traffic may have moved, restore the recorded deployment and say so loudly.
//
// The versions flow never applies routes, custom domains or cron triggers, so it cannot move a
// hostname between Workers. Every external call goes through ctx.runner, ctx.cloudflare, ctx.fetch.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  ConfigError, configHazards, declaredBindingNames, declaredCrons, declaredMigrations, declaredRoutes,
  environmentNames, loadWranglerConfig, pendingMigrations, selectBlock, workerBlocks,
} from './wrangler-config.mjs'
import { inspectSource } from './source.mjs'
import { deploymentVersions, sameTraffic } from './cloudflare.mjs'
import { parseWranglerOutput, redact, resolveWrangler, secretValues } from './process.mjs'
import { SettingsError, loadSettings } from './settings.mjs'

export const EXIT = { ok: 0, refused: 1, usage: 2, rolledBack: 3, manualAction: 4 }
const RECORD_VERSION = 'spine-worker-release.v1'
const MESSAGE_LIMIT = 1000 // Cloudflare truncates version and deployment messages at 1000 bytes
const SECRET_TYPES = new Set(['secret_text', 'secret_key'])
const EVIDENCE_POLICY = {
  declaredIsNotObserved: true,
  successfulDeployIsNotReconciled: true,
  readbackRequiredForReconciliation: true,
  secretValuesNeverLogged: true,
}

export const USAGE = `Usage:
  node tools/deploy-worker.mjs --config <wrangler config> (--env <name> | --top-level) [options]
  node tools/deploy-worker.mjs rollback --worker <name> (--to <version-id> | --previous) [--message <text>] [--yes] [--dry-run]
  node tools/deploy-worker.mjs scan

Deploy options:
  --env <name>            Deploy the [env.<name>] block. Required when the config has env blocks,
                          unless --top-level is given.
  --top-level             Deploy the top-level Worker of a config that also has env blocks.
  --message <text>        Operator message recorded on the version (default: the commit subject).
  --dry-run               Run every check and the wrangler dry run; change nothing.
  --yes                   Confirm without a prompt (required when stdin is not a terminal).
  --branch <name>         Name the pushed branch when HEAD is detached.
  --no-fetch              Skip refreshing <remote>/<branch> (dry runs only).
  --allow-domain-change   Deploy although the config's routes or custom domains differ from the
                          live attachments. The tool never applies routes or domains itself.
  --allow-binding-drop    Deploy although live bindings or vars are missing from the config
                          (the upload removes them).
  --allow-migrations      Deploy although the upload applies Durable Object migrations.
  --verbose               Echo wrangler output while it runs.

Environment: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (see docs/WORKER_DEPLOYS.md).
Exit codes: 0 done, 1 refused or failed with live traffic unchanged, 2 usage, 3 failed and rolled
back automatically, 4 failed and needs manual action.`

class UsageError extends Error {}

export function fitBytes(text, limit = MESSAGE_LIMIT) {
  const value = String(text)
  if (Buffer.byteLength(value) <= limit) return value
  let out = ''
  for (const ch of value) {
    if (Buffer.byteLength(out + ch + '…') > limit) break
    out += ch
  }
  return `${out}…`
}

export function versionMessage(source, operatorMessage) {
  return fitBytes(`${source.repository}@${source.branch} ${source.commit}: ${operatorMessage}`)
}

function parseCommand(argv) {
  const [first, ...rest] = argv
  const command = ['rollback', 'scan', 'help'].includes(first) ? first : 'deploy'
  const args = command === 'deploy' ? argv : rest
  const options = {
    help: { type: 'boolean', short: 'h' },
    config: { type: 'string', short: 'c' },
    env: { type: 'string', short: 'e' },
    'top-level': { type: 'boolean' },
    message: { type: 'string', short: 'm' },
    'dry-run': { type: 'boolean' },
    yes: { type: 'boolean', short: 'y' },
    branch: { type: 'string' },
    'no-fetch': { type: 'boolean' },
    'allow-domain-change': { type: 'boolean' },
    'allow-binding-drop': { type: 'boolean' },
    'allow-migrations': { type: 'boolean' },
    verbose: { type: 'boolean' },
    worker: { type: 'string' },
    to: { type: 'string' },
    previous: { type: 'boolean' },
  }
  let parsed
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true })
  } catch (error) {
    throw new UsageError(error.message)
  }
  if (parsed.positionals.length) throw new UsageError(`Unexpected argument: ${parsed.positionals[0]}`)
  const flags = parsed.values
  const allowed = {
    deploy: ['help', 'config', 'env', 'top-level', 'message', 'dry-run', 'yes', 'branch', 'no-fetch', 'allow-domain-change', 'allow-binding-drop', 'allow-migrations', 'verbose'],
    rollback: ['help', 'worker', 'to', 'previous', 'message', 'yes', 'dry-run', 'verbose'],
    scan: ['help'],
    help: ['help'],
  }[command]
  for (const flag of Object.keys(flags)) if (!allowed.includes(flag)) throw new UsageError(`--${flag} is not an option of ${command}`)
  if (command === 'deploy' && !flags.help) {
    if (!flags.config) throw new UsageError('--config <wrangler config> is required')
    if (flags['no-fetch'] && !flags['dry-run']) throw new UsageError('--no-fetch is only allowed with --dry-run')
    if (flags.message !== undefined && !flags.message.trim()) throw new UsageError('--message must not be empty')
  }
  if (command === 'rollback' && !flags.help) {
    if (!flags.worker) throw new UsageError('--worker <name> is required')
    if (!/^[a-z0-9_][a-z0-9-_]*$/.test(flags.worker)) throw new UsageError('--worker must be a Worker name')
    if (Boolean(flags.to) === Boolean(flags.previous)) throw new UsageError('Pass exactly one of --to <version-id> or --previous')
    if (flags.to && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(flags.to)) throw new UsageError('--to must be a Worker version id (UUID)')
  }
  return { command, flags }
}

// ctx: { argv, root, cwd, env, runner, createCloudflare, fetch, now, sleep, prompt, stdout, stderr, makeTempDir }
export async function run(options) {
  const ctx = {
    cwd: options.root,
    env: {},
    now: () => new Date(),
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    prompt: null,
    makeTempDir: () => mkdtempSync(join(tmpdir(), 'deploy-worker-')),
    ...options,
  }
  ctx.secrets = secretValues(ctx.env)
  ctx.log = text => ctx.stderr.write(`${redact(text, ctx.secrets)}\n`)
  let parsed
  try {
    parsed = parseCommand(ctx.argv)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    ctx.stderr.write(`${error.message}\n\n${USAGE}\n`)
    return EXIT.usage
  }
  if (parsed.command === 'help' || parsed.flags.help) {
    ctx.stdout.write(`${USAGE}\n`)
    return EXIT.ok
  }
  try {
    const loaded = loadSettings(ctx.root)
    ctx.settings = loaded.settings
    ctx.authority = loaded.authority
    ctx.accountId = loaded.accountId
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error
    ctx.log(`deploy-worker: ${error.message}`)
    return EXIT.refused
  }
  if (parsed.command === 'scan') return scanCommand(ctx)
  if (parsed.command === 'rollback') return rollbackCommand(ctx, parsed.flags)
  return deployCommand(ctx, parsed.flags)
}

// ---------------------------------------------------------------------------------------------
// deploy

async function deployCommand(ctx, flags) {
  const { root, settings } = ctx
  const startedAt = ctx.now()
  const checks = []
  const warnings = []
  const check = (id, ok, message) => { checks.push({ id, ok, message }); return ok }

  const configPath = resolve(ctx.cwd, flags.config)
  const configRel = relative(root, configPath)
  if (configRel.startsWith('..') || isAbsolute(configRel)) {
    ctx.log(`deploy-worker: --config must point inside the repository (${root}).`)
    return EXIT.refused
  }

  let config = null
  let selection = { env: null, workerName: null, block: null, errors: [] }
  try {
    config = loadWranglerConfig(configPath, configRel)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    check('config', false, error.message)
  }
  if (config) {
    for (const hazard of configHazards(config, settings)) check(hazard.id, false, hazard.message)
    selection = selectBlock(config, { env: flags.env ?? null, topLevel: Boolean(flags['top-level']) })
    for (const error of selection.errors) check('environment', false, error)
    if (!selection.errors.length) check('environment', true, `${configRel}${selection.env ? ` [env.${selection.env}]` : ' (top level)'} deploys the Worker "${selection.workerName}".`)
  }
  const worker = selection.errors.length ? null : selection.workerName
  const workerSettings = worker ? settings.workers[worker] ?? {} : {}

  const { checks: sourceChecks, warnings: sourceWarnings, source } = await inspectSource({
    runner: ctx.runner, root, settings, authority: ctx.authority, branch: flags.branch ?? null, env: ctx.env, fetch: !flags['no-fetch'],
  })
  checks.push(...sourceChecks)
  warnings.push(...sourceWarnings)

  const operatorMessage = redact((flags.message ?? source.subject ?? 'redeploy').trim(), ctx.secrets)
  const plan = {
    worker,
    config: configRel,
    environment: selection.env,
    topLevel: Boolean(flags['top-level']),
    source,
    message: { tag: source.shortCommit, version: source.commit && source.branch ? versionMessage(source, operatorMessage) : null, operator: operatorMessage },
    live: { state: 'not_observed' },
    routing: null,
    bindings: null,
    migrations: null,
    crons: null,
    healthProbe: workerSettings.healthProbe ? { url: workerSettings.healthProbe.url } : null,
    wrangler: null,
  }

  // Live state. Dry runs work without credentials; a real deploy needs them.
  let client = null
  const credentials = { accountId: ctx.env.CLOUDFLARE_ACCOUNT_ID, token: ctx.env.CLOUDFLARE_API_TOKEN }
  if (!credentials.accountId || !credentials.token) {
    if (flags['dry-run']) warnings.push('CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID is not set: live deployment, domains, bindings and migrations were not checked.')
    else check('credentials', false, 'CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set (see docs/WORKER_DEPLOYS.md for the token scopes).')
  } else if (credentials.accountId !== ctx.accountId) {
    check('cloudflare-account', false, 'CLOUDFLARE_ACCOUNT_ID does not match the account snapshot configured in infra/deploy/workers.json.')
  } else {
    client = ctx.createCloudflare(credentials)
  }
  if (client && worker && config) {
    try {
      await inspectLive(ctx, { client, worker, config, selection, flags, plan, check, warnings })
    } catch (error) {
      check('live-state', false, `Cannot read the live state of ${worker}: ${error.message}`)
    }
  }

  // wrangler dry run: bundles the Worker exactly as the upload will, without contacting Cloudflare.
  const scratch = ctx.makeTempDir()
  let exitCode
  try {
    const wrangler = resolveWrangler({ root, configDir: dirname(configPath), version: settings.wrangler.version })
    plan.wrangler = { source: wrangler.source, version: null }
    if (worker) {
      const dry = await wranglerCall(ctx, wrangler, ['deploy', '--dry-run', '--outdir', join(scratch, 'bundle'), '--config', configPath, ...envArgs(selection)], { cwd: dirname(configPath), scratch, label: 'dry-run', verbose: flags.verbose })
      plan.wrangler.version = dry.session?.wrangler_version ?? null
      if (dry.code !== 0) check('wrangler-dry-run', false, `wrangler deploy --dry-run failed (exit ${dry.code}): ${dry.tail}`)
      else {
        const resolved = dry.entry('deploy')?.worker_name ?? null
        check('wrangler-dry-run', resolved === worker, resolved === worker
          ? `wrangler${plan.wrangler.version ? ` ${plan.wrangler.version}` : ''} bundled the Worker and resolves the same name.`
          : `wrangler resolves this config to "${resolved}", but the tool resolved "${worker}". Refusing to guess.`)
      }
    }

    const refusals = checks.filter(entry => !entry.ok)
    printPlan(ctx, { plan, checks, warnings })
    if (flags['dry-run']) {
      ctx.stdout.write(`${JSON.stringify({ state: refusals.length ? 'refused' : 'ready', dryRun: true, plan, checks, warnings }, null, 2)}\n`)
      exitCode = refusals.length ? EXIT.refused : EXIT.ok
      return exitCode
    }
    if (refusals.length) {
      ctx.log(`deploy-worker: refused, nothing was changed (${refusals.length} failed check${refusals.length === 1 ? '' : 's'}).`)
      ctx.stdout.write(`${JSON.stringify({ state: 'refused', plan, checks, warnings }, null, 2)}\n`)
      exitCode = EXIT.refused
      return exitCode
    }
    if (!(await confirm(ctx, flags, `Deploy ${source.shortCommit} to ${worker} at 100%?`, worker))) {
      ctx.stdout.write(`${JSON.stringify({ state: 'refused', reason: 'not confirmed', plan }, null, 2)}\n`)
      exitCode = EXIT.refused
      return exitCode
    }
    exitCode = await execute(ctx, { client, wrangler, worker, configPath, selection, source, plan, warnings, startedAt, scratch, flags, workerSettings })
    return exitCode
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function envArgs(selection) {
  return selection.env ? ['--env', selection.env] : []
}

async function inspectLive(ctx, { client, worker, config, selection, flags, plan, check, warnings }) {
  const deployments = await client.getDeployments(worker)
  if (!deployments || !deployments.length) {
    check('worker-exists', false, `${worker} has no live deployment on this account. This tool redeploys existing Workers in place under their live names (ADR-2026-12-18-04); create new Workers deliberately.`)
    return
  }
  const active = deployments[0]
  const versions = deploymentVersions(active)
  plan.live = {
    state: 'observed',
    deploymentId: active.id,
    createdOn: active.created_on ?? null,
    source: active.source ?? null,
    versions,
  }
  check('worker-exists', true, `${worker} serves ${versions.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + ')}.`)
  if (versions.length > 1) warnings.push(`${worker} is mid-way through a gradual rollout (${versions.length} versions). Deploying moves 100% to the new version; a rollback restores the split.`)

  // Routes and custom domains: the versions flow never changes them, but a later plain
  // `wrangler deploy` would apply the config (moving custom domains without asking when no terminal
  // is attached, and detaching undeclared ones). The config must agree with what is live.
  const routes = declaredRoutes(config.raw, selection)
  const routing = await inspectRouting(client, worker, routes)
  plan.routing = routing
  const mismatched = routing.declared.filter(entry => entry.state !== 'attached')
  if (!mismatched.length) {
    check('routing', true, routing.declared.length
      ? `All ${routing.declared.length} declared route(s) and custom domain(s) are already attached to ${worker}.`
      : 'The config declares no routes or custom domains.')
  } else {
    const detail = mismatched.map(entry => `${entry.value} (${entry.kind}, ${entry.attachedTo ? `attached to ${entry.attachedTo}` : 'not attached'})`).join(', ')
    if (flags['allow-domain-change']) {
      check('routing', true, `Declared but not attached to ${worker}: ${detail}. Allowed by --allow-domain-change; this deploy leaves them as they are live.`)
      warnings.push(`Routing differs from the config: ${detail}. Applying it is a separate, deliberate step (see docs/WORKER_DEPLOYS.md).`)
    } else {
      check('routing', false, `Declared but not attached to ${worker}: ${detail}. A plain \`wrangler deploy\` of this config would move or create them. Fix the config, or pass --allow-domain-change after a deliberate decision.`)
    }
  }
  for (const entry of routing.undeclaredAttached) {
    warnings.push(`${entry.value} (${entry.kind}) is attached to ${worker} but not declared in ${config.path}. This deploy keeps it; a plain \`wrangler deploy\` would detach it. Declare it in the config.`)
  }

  // Bindings: the upload replaces every non-secret binding with the config's (keepVars is false and
  // secrets are kept), so live bindings missing from the config disappear.
  const live = new Map()
  for (const entry of versions) {
    const version = await client.getVersion(worker, entry.versionId)
    for (const binding of version?.resources?.bindings ?? version?.bindings ?? []) {
      if (!SECRET_TYPES.has(binding.type)) live.set(binding.name, binding.type)
    }
  }
  const declared = declaredBindingNames(config.raw, selection)
  const dropped = [...live].filter(([name]) => !declared.has(name)).map(([name, type]) => ({ name, type }))
  const added = [...declared].filter(name => !live.has(name)).sort()
  plan.bindings = { dropped, added }
  if (!dropped.length) check('bindings', true, `Every live binding and var is declared in the config${added.length ? `; the config adds ${added.join(', ')}` : ''}.`)
  else {
    const detail = dropped.map(entry => `${entry.name} (${entry.type})`).join(', ')
    if (flags['allow-binding-drop']) {
      check('bindings', true, `The upload removes ${detail}. Allowed by --allow-binding-drop.`)
      warnings.push(`Removing live bindings: ${detail}.`)
    } else {
      check('bindings', false, `The upload would remove live bindings or vars that the config does not declare: ${detail}. Declare them in the config, or pass --allow-binding-drop.`)
    }
  }

  // Durable Object migrations: in-place redeploys must keep class names and data.
  const scriptInfo = await client.getScript(worker)
  const liveTag = scriptInfo?.migration_tag ?? null
  const migration = pendingMigrations(declaredMigrations(config.raw, selection), liveTag)
  plan.migrations = { liveTag, state: migration.state, steps: migration.steps.map(step => ({ tag: step.tag ?? null, ...summariseMigration(step) })) }
  if (['none', 'in-sync'].includes(migration.state)) {
    check('durable-object-migrations', true, migration.state === 'none' ? 'The config declares no Durable Object migrations.' : `Durable Object migrations are in sync (live tag ${liveTag}).`)
  } else {
    const why = {
      all: `the Worker has no migration tag, so wrangler applies all ${migration.steps.length} step(s)`,
      'live-tag-not-in-config': `the live tag "${liveTag}" is not in the config, so wrangler replays all ${migration.steps.length} step(s)`,
      pending: `wrangler applies ${migration.steps.length} pending step(s) after "${liveTag}"`,
    }[migration.state]
    const steps = plan.migrations.steps.map(step => `${step.tag ?? '?'}: ${step.summary}`).join('; ')
    if (flags['allow-migrations']) {
      check('durable-object-migrations', true, `${why} (${steps}). Allowed by --allow-migrations.`)
      warnings.push(`Durable Object migrations will run: ${steps}.`)
    } else {
      check('durable-object-migrations', false, `The upload would change Durable Objects: ${why} (${steps}). Durable Object data survives only while class names stay. Reconcile the config's migrations with the live tag, or pass --allow-migrations after review.`)
    }
  }

  const liveCrons = (await client.getSchedules(worker)).map(entry => String(entry.cron)).sort()
  const configCrons = declaredCrons(config.raw, selection).sort()
  plan.crons = { live: liveCrons, declared: configCrons }
  if (liveCrons.join('\n') !== configCrons.join('\n')) {
    warnings.push(`Cron triggers differ (live: ${liveCrons.join(', ') || 'none'}; config: ${configCrons.join(', ') || 'none'}). This deploy does not change triggers; the live crons stay.`)
  }
}

function summariseMigration(step) {
  const parts = []
  for (const key of ['new_classes', 'new_sqlite_classes', 'deleted_classes']) if (Array.isArray(step[key]) && step[key].length) parts.push(`${key} ${step[key].join(', ')}`)
  for (const key of ['renamed_classes', 'transferred_classes']) if (Array.isArray(step[key]) && step[key].length) parts.push(`${key} ${step[key].map(item => `${item.from ?? item.from_script ?? '?'}→${item.to ?? '?'}`).join(', ')}`)
  const destructive = ['deleted_classes', 'renamed_classes', 'transferred_classes'].some(key => Array.isArray(step[key]) && step[key].length)
  return { summary: parts.join('; ') || 'no class changes', destructive }
}

async function inspectRouting(client, worker, routes) {
  const declared = []
  const customDomains = routes.filter(route => route.customDomain)
  const zoneRoutes = routes.filter(route => !route.customDomain)
  const attachedDomains = (await client.listWorkerDomains({ service: worker })).filter(entry => entry.service === worker)
  for (const route of customDomains) {
    const owners = (await client.listWorkerDomains({ hostname: route.pattern })).filter(entry => entry.hostname === route.pattern)
    const owner = owners[0]?.service ?? null
    declared.push({ kind: 'custom_domain', value: route.pattern, attachedTo: owner, state: owner === worker ? 'attached' : owner ? 'attached_elsewhere' : 'not_attached' })
  }
  const liveRoutes = []
  for (const zone of await client.listZones()) {
    for (const route of await client.listZoneRoutes(zone.id)) liveRoutes.push({ pattern: route.pattern, script: route.script ?? null, zone: zone.name })
  }
  for (const route of zoneRoutes) {
    const owner = liveRoutes.find(entry => entry.pattern === route.pattern)?.script ?? null
    declared.push({ kind: 'route', value: route.pattern, attachedTo: owner, state: owner === worker ? 'attached' : owner ? 'attached_elsewhere' : 'not_attached' })
  }
  const undeclaredAttached = [
    ...attachedDomains.filter(entry => !customDomains.some(route => route.pattern === entry.hostname)).map(entry => ({ kind: 'custom_domain', value: entry.hostname })),
    ...liveRoutes.filter(entry => entry.script === worker && !zoneRoutes.some(route => route.pattern === entry.pattern)).map(entry => ({ kind: 'route', value: entry.pattern })),
  ]
  return { declared, undeclaredAttached }
}

function printPlan(ctx, { plan, checks, warnings }) {
  ctx.log(`\ndeploy-worker plan — ${plan.worker ?? '(unresolved Worker)'} from ${plan.config}${plan.environment ? ` [env.${plan.environment}]` : plan.topLevel ? ' (top level)' : ''}`)
  if (plan.source.commit) ctx.log(`  source   ${plan.source.repository}@${plan.source.branch ?? '?'} ${plan.source.commit}`)
  if (plan.live.state === 'observed') ctx.log(`  live     ${plan.live.versions.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + ')}`)
  for (const entry of checks) ctx.log(`  ${entry.ok ? 'ok  ' : 'FAIL'}     ${entry.id}: ${entry.message}`)
  for (const warning of warnings) ctx.log(`  warn     ${warning}`)
}

async function confirm(ctx, flags, question, expected) {
  if (flags.yes) return true
  if (!ctx.prompt) {
    ctx.log('deploy-worker: refusing to deploy without confirmation. Pass --yes for a non-interactive run.')
    return false
  }
  const answer = await ctx.prompt(`${question} Type the Worker name to confirm: `)
  if (String(answer ?? '').trim() === expected) return true
  ctx.log('deploy-worker: not confirmed; nothing was changed.')
  return false
}

// Runs wrangler with an output file, and returns { code, entries, entry(type), session, tail }.
async function wranglerCall(ctx, wrangler, args, { cwd, scratch, label, verbose }) {
  const outputFile = join(scratch, `${label}.ndjson`)
  const result = await ctx.runner(wrangler.command, [...wrangler.args, ...args], {
    cwd,
    // CLOUDFLARE_ENV would silently select an env when --env is absent (wrangler 4.76: args.env ?? CLOUDFLARE_ENV).
    env: { WRANGLER_OUTPUT_FILE_PATH: outputFile, WRANGLER_OUTPUT_FILE_DIRECTORY: undefined, CLOUDFLARE_ENV: undefined, FORCE_COLOR: '0' },
    onOutput: verbose ? chunk => ctx.stderr.write(redact(chunk, ctx.secrets)) : undefined,
  })
  const entries = existsSync(outputFile) ? parseWranglerOutput(readFileSync(outputFile, 'utf8')) : []
  const output = redact(`${result.stdout}\n${result.stderr}`, ctx.secrets).replace(/\x1b\[[0-9;]*m/g, '')
  const tail = output.trim().split('\n').filter(Boolean).slice(-6).join(' | ') || 'no output'
  return {
    code: result.code,
    entries,
    entry: type => entries.filter(item => item.type === type).at(-1) ?? null,
    session: entries.find(item => item.type === 'wrangler-session') ?? null,
    tail,
  }
}

function recordPath(ctx, worker, startedAt, kind, suffix) {
  const stamp = startedAt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  return join(ctx.root, ctx.settings.recordDirectory, worker, `${stamp}-${kind}${suffix ? `-${suffix}` : ''}.json`)
}

function writeRecord(ctx, path, record) {
  record.updatedAt = ctx.now().toISOString()
  mkdirSync(dirname(path), { recursive: true })
  const safeRecord = JSON.stringify(record, (_key, value) => typeof value === 'string' ? redact(value, ctx.secrets) : value, 2)
  writeFileSync(path, `${safeRecord}\n`)
}

function ciContext(env) {
  if (env.GITHUB_ACTIONS !== 'true') return null
  return { provider: 'github-actions', workflowRef: env.GITHUB_WORKFLOW_REF ?? null, runId: env.GITHUB_RUN_ID ?? null, runAttempt: env.GITHUB_RUN_ATTEMPT ?? null }
}

function packageManager(root) {
  try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).packageManager ?? null } catch { return null }
}

function timeline(ctx, record, step, state, detail) {
  record.timeline.push({ at: ctx.now().toISOString(), step, state, ...(detail ? { detail } : {}) })
}

async function execute(ctx, { client, wrangler, worker, configPath, selection, source, plan, warnings, startedAt, scratch, flags, workerSettings }) {
  const path = recordPath(ctx, worker, startedAt, 'deploy', source.shortCommit)
  const relPath = relative(ctx.root, path)
  const record = {
    version: RECORD_VERSION,
    kind: 'deploy',
    state: 'previous_recorded',
    worker,
    config: plan.config,
    environment: selection.env,
    topLevel: plan.topLevel,
    startedAt: startedAt.toISOString(),
    updatedAt: null,
    source: { ...source },
    operator: { message: plan.message.operator, interactive: !flags.yes, ci: ciContext(ctx.env) },
    toolchain: { node: process.version, wrangler: plan.wrangler.version, wranglerSource: plan.wrangler.source, packageManager: packageManager(ctx.root) },
    previous: { deploymentId: plan.live.deploymentId, createdOn: plan.live.createdOn, source: plan.live.source, versions: plan.live.versions },
    checks: { routing: plan.routing, bindings: plan.bindings, migrations: plan.migrations, crons: plan.crons, warnings },
    upload: null,
    deployment: null,
    health: { state: workerSettings.healthProbe ? 'pending' : 'not_declared' },
    rollback: null,
    timeline: [],
    deploymentComplete: false,
    reconciled: false,
    evidencePolicy: EVIDENCE_POLICY,
  }
  timeline(ctx, record, 'record-previous', 'observed', plan.live.versions.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + '))
  writeRecord(ctx, path, record)
  ctx.log(`\nRecorded the current deployment of ${worker} in ${relPath}.`)

  // Upload: a new version, not yet serving traffic.
  const tag = source.shortCommit
  const message = versionMessage(source, plan.message.operator)
  const upload = await wranglerCall(ctx, wrangler, ['versions', 'upload', '--config', configPath, ...envArgs(selection), '--tag', tag, '--message', message], { cwd: dirname(configPath), scratch, label: 'upload', verbose: flags.verbose })
  const uploaded = upload.entry('version-upload')
  const versionId = uploaded?.version_id ?? null
  if (upload.code !== 0 || !versionId || uploaded.worker_name !== worker) {
    const reason = upload.code !== 0 ? `wrangler versions upload failed (exit ${upload.code}): ${upload.tail}`
      : !versionId ? 'wrangler did not report the uploaded version id'
        : `wrangler uploaded to "${uploaded.worker_name}", not "${worker}"`
    record.upload = { state: 'failed', reason, versionId }
    record.state = 'failed_unchanged'
    timeline(ctx, record, 'upload', 'failed', reason)
    writeRecord(ctx, path, record)
    ctx.log(`deploy-worker: ${reason}. Live traffic was not changed (${relPath}).`)
    ctx.stdout.write(`${JSON.stringify({ state: record.state, record: relPath, reason }, null, 2)}\n`)
    return EXIT.refused
  }
  record.upload = { state: 'executed', versionId, tag, message, previewUrl: uploaded.preview_url ?? null }
  record.state = 'uploaded'
  timeline(ctx, record, 'upload', 'executed', versionId)
  writeRecord(ctx, path, record)
  ctx.log(`Uploaded version ${versionId} (tag ${tag}).`)

  // Deploy the new version to 100% of traffic.
  const target = [{ versionId, percentage: 100 }]
  const deploy = await wranglerCall(ctx, wrangler, ['versions', 'deploy', `${versionId}@100%`, '--name', worker, '--message', message, '--yes'], { cwd: ctx.root, scratch, label: 'deploy', verbose: flags.verbose })
  record.deployment = { state: deploy.code === 0 ? 'executed' : 'failed', target, readBack: null }
  timeline(ctx, record, 'deploy', record.deployment.state, deploy.code === 0 ? `${versionId}@100%` : deploy.tail)
  if (deploy.code === 0) record.state = 'deployed_unverified'
  writeRecord(ctx, path, record)

  // Read back what Cloudflare serves now. This decides whether traffic moved.
  const readBack = await readDeployment(ctx, client, worker, target)
  record.deployment.readBack = { state: readBack.ok ? 'read_back' : 'mismatch', versions: readBack.versions, deploymentId: readBack.deploymentId, error: readBack.error ?? null }
  timeline(ctx, record, 'read-back', readBack.ok ? 'read_back' : 'mismatch', readBack.versions ? readBack.versions.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + ') : readBack.error)
  writeRecord(ctx, path, record)

  if (!readBack.ok) {
    // Only a failed deploy command with the previous deployment still serving proves nothing changed.
    // Anything else (including a "successful" command the API does not show) restores the record.
    if (deploy.code !== 0 && readBack.versions && sameTraffic(readBack.versions, plan.live.versions)) {
      record.state = 'failed_unchanged'
      timeline(ctx, record, 'outcome', 'failed', 'the previous deployment is still serving')
      writeRecord(ctx, path, record)
      ctx.log(`deploy-worker: the deploy did not take effect; ${worker} still serves the recorded previous deployment. Nothing to roll back (${relPath}).`)
      ctx.stdout.write(`${JSON.stringify({ state: record.state, record: relPath, versionId }, null, 2)}\n`)
      return EXIT.refused
    }
    return rollBack(ctx, { client, wrangler, worker, record, path, relPath, scratch, flags, reason: `the deployment does not show ${versionId} at 100%${readBack.error ? ` (${readBack.error})` : ''}` })
  }
  ctx.log(`Read back: ${worker} serves ${versionId} at 100%.`)

  if (workerSettings.healthProbe) {
    const health = await probeHealth(ctx, workerSettings.healthProbe)
    record.health = health
    timeline(ctx, record, 'health', health.state, `${health.url} → ${health.status ?? health.error}`)
    writeRecord(ctx, path, record)
    if (health.state !== 'observed_passing') {
      return rollBack(ctx, { client, wrangler, worker, record, path, relPath, scratch, flags, reason: `health probe ${health.url} failed (${health.status ? `HTTP ${health.status}` : health.error}) after ${health.attempts} attempt(s)` })
    }
    ctx.log(`Health probe passed: ${health.url} → HTTP ${health.status}.`)
  }

  record.state = record.health.state === 'observed_passing' ? 'healthy' : 'read_back'
  record.deploymentComplete = true
  timeline(ctx, record, 'outcome', record.state)
  writeRecord(ctx, path, record)
  ctx.log(`Done: ${worker} runs ${source.repository}@${source.branch} ${source.commit} as version ${versionId}. Record: ${relPath}`)
  if (record.health.state === 'not_declared') ctx.log(`No health probe is declared for ${worker} in infra/deploy/workers.json; only the deployment read-back was checked.`)
  ctx.stdout.write(`${JSON.stringify({ state: record.state, worker, versionId, tag, commit: source.commit, record: relPath }, null, 2)}\n`)
  return EXIT.ok
}

async function readDeployment(ctx, client, worker, expected, attempts = 3) {
  let last = { ok: false, versions: null }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const deployments = await client.getDeployments(worker)
      const versions = deploymentVersions(deployments?.[0])
      last = { ok: sameTraffic(versions, expected), versions, deploymentId: deployments?.[0]?.id ?? null }
      if (last.ok) return last
    } catch (error) {
      last = { ok: false, versions: null, error: error.message }
    }
    if (attempt < attempts) await ctx.sleep(2000)
  }
  return last
}

async function probeHealth(ctx, probe) {
  const attempts = probe.attempts ?? ctx.settings.health.attempts
  const intervalMs = probe.intervalMs ?? ctx.settings.health.intervalMs
  const timeoutMs = probe.timeoutMs ?? ctx.settings.health.timeoutMs
  const expectStatus = probe.expectStatus ?? 200
  let last = {}
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await ctx.fetch(probe.url, { method: 'GET', redirect: 'manual', headers: { 'user-agent': 'spine-deploy-worker' }, signal: AbortSignal.timeout(timeoutMs) })
      let ok = response.status === expectStatus
      // The body is only searched, never printed or recorded.
      if (ok && probe.expectBodyIncludes) ok = (await response.text()).includes(probe.expectBodyIncludes)
      last = { status: response.status, error: ok || response.status !== expectStatus ? null : 'expected text not found' }
      if (ok) return { state: 'observed_passing', url: probe.url, status: response.status, attempts: attempt }
    } catch (error) {
      last = { status: null, error: error.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : error.message }
    }
    if (attempt < attempts) await ctx.sleep(intervalMs)
  }
  return { state: 'observed_failing', url: probe.url, status: last.status ?? null, error: last.error ?? null, attempts }
}

async function rollBack(ctx, { client, wrangler, worker, record, path, relPath, scratch, flags, reason }) {
  const versions = record.previous.versions
  const specs = versions.map(entry => `${entry.versionId}@${entry.percentage}%`)
  const message = fitBytes(`automatic rollback of ${worker}: ${reason}`)
  const restore = await wranglerCall(ctx, wrangler, ['versions', 'deploy', ...specs, '--name', worker, '--message', message, '--yes'], { cwd: ctx.root, scratch, label: 'rollback', verbose: flags.verbose })
  const check = await readDeployment(ctx, client, worker, versions)
  record.rollback = { reason, to: versions, command: restore.code === 0 ? 'executed' : 'failed', readBack: check.ok ? 'read_back' : 'mismatch', active: check.versions, error: restore.code === 0 ? null : restore.tail }
  record.state = check.ok ? 'rolled_back' : 'rollback_failed'
  timeline(ctx, record, 'rollback', record.state, specs.join(' + '))
  writeRecord(ctx, path, record)
  const bar = '!'.repeat(78)
  ctx.log(`\n${bar}`)
  if (check.ok) {
    ctx.log(`!! AUTOMATIC ROLLBACK: ${worker} was restored to ${specs.join(' + ')}`)
    ctx.log(`!! Reason: ${reason}`)
    ctx.log(`!! Read back: the restored deployment is serving. Record: ${relPath}`)
  } else {
    ctx.log(`!! AUTOMATIC ROLLBACK FAILED for ${worker}. MANUAL ACTION NEEDED.`)
    ctx.log(`!! Reason for rollback: ${reason}`)
    ctx.log(`!! Restore with: node tools/deploy-worker.mjs rollback --worker ${worker} --to ${versions[0]?.versionId ?? '<version-id>'} --yes`)
    ctx.log(`!! Serving now: ${check.versions ? check.versions.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + ') : `unknown (${check.error ?? 'no read-back'})`}. Record: ${relPath}`)
  }
  ctx.log(bar)
  ctx.stdout.write(`${JSON.stringify({ state: record.state, worker, reason, restored: versions, record: relPath }, null, 2)}\n`)
  return check.ok ? EXIT.rolledBack : EXIT.manualAction
}

// ---------------------------------------------------------------------------------------------
// rollback

async function rollbackCommand(ctx, flags) {
  const worker = flags.worker
  const credentials = { accountId: ctx.env.CLOUDFLARE_ACCOUNT_ID, token: ctx.env.CLOUDFLARE_API_TOKEN }
  if (!credentials.accountId || !credentials.token) {
    ctx.log('deploy-worker: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set.')
    return EXIT.refused
  }
  if (credentials.accountId !== ctx.accountId) {
    ctx.log('deploy-worker: CLOUDFLARE_ACCOUNT_ID does not match the account snapshot configured in infra/deploy/workers.json.')
    return EXIT.refused
  }
  const client = ctx.createCloudflare(credentials)
  let deployments, version
  try {
    deployments = await client.getDeployments(worker)
    if (deployments?.length && flags.to) version = await client.getVersion(worker, flags.to)
  } catch (error) {
    ctx.log(`deploy-worker: cannot verify rollback inputs for ${worker}: ${error.message}`)
    return EXIT.refused
  }
  if (!deployments || !deployments.length) {
    ctx.log(`deploy-worker: ${worker} has no deployment on this account.`)
    return EXIT.refused
  }
  const current = deploymentVersions(deployments[0])
  let target
  if (flags.to) {
    if (!version) {
      ctx.log(`deploy-worker: ${worker} has no version ${flags.to}.`)
      return EXIT.refused
    }
    target = [{ versionId: flags.to, percentage: 100 }]
  } else {
    if (deployments.length < 2) {
      ctx.log(`deploy-worker: ${worker} has no earlier deployment to return to.`)
      return EXIT.refused
    }
    target = deploymentVersions(deployments[1])
  }
  const specs = target.map(entry => `${entry.versionId}@${entry.percentage}%`)
  ctx.log(`\ndeploy-worker rollback — ${worker}`)
  ctx.log(`  serving  ${current.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + ')}`)
  ctx.log(`  restore  ${specs.join(' + ')}${flags.previous ? ' (the deployment before the current one)' : ''}`)
  if (sameTraffic(current, target)) {
    ctx.log('Nothing to do: that deployment is already serving.')
    ctx.stdout.write(`${JSON.stringify({ state: 'unchanged', worker, serving: current }, null, 2)}\n`)
    return EXIT.ok
  }
  if (flags['dry-run']) {
    ctx.stdout.write(`${JSON.stringify({ state: 'ready', dryRun: true, worker, serving: current, restore: target }, null, 2)}\n`)
    return EXIT.ok
  }
  if (!(await confirm(ctx, flags, `Roll ${worker} back to ${specs.join(' + ')}?`, worker))) return EXIT.refused

  const startedAt = ctx.now()
  const path = recordPath(ctx, worker, startedAt, 'rollback', null)
  const relPath = relative(ctx.root, path)
  const reason = (flags.message ?? 'manual rollback').trim()
  const record = {
    version: RECORD_VERSION,
    kind: 'rollback',
    state: 'previous_recorded',
    worker,
    startedAt: startedAt.toISOString(),
    updatedAt: null,
    operator: { message: reason, interactive: !flags.yes, ci: ciContext(ctx.env) },
    previous: { deploymentId: deployments[0].id, createdOn: deployments[0].created_on ?? null, versions: current },
    rollback: { to: target, mode: flags.previous ? 'previous' : 'version', command: null, readBack: null },
    timeline: [],
    deploymentComplete: false,
    reconciled: false,
    evidencePolicy: EVIDENCE_POLICY,
  }
  timeline(ctx, record, 'record-previous', 'observed', current.map(entry => `${entry.versionId}@${entry.percentage}%`).join(' + '))
  writeRecord(ctx, path, record)

  const scratch = ctx.makeTempDir()
  try {
    const wrangler = resolveWrangler({ root: ctx.root, configDir: ctx.root, version: ctx.settings.wrangler.version })
    const message = fitBytes(`rollback of ${worker}: ${reason}`)
    const restore = await wranglerCall(ctx, wrangler, ['versions', 'deploy', ...specs, '--name', worker, '--message', message, '--yes'], { cwd: ctx.root, scratch, label: 'rollback', verbose: flags.verbose })
    record.toolchain = { node: process.version, wrangler: restore.session?.wrangler_version ?? null, wranglerSource: wrangler.source }
    const check = await readDeployment(ctx, client, worker, target)
    record.rollback.command = restore.code === 0 ? 'executed' : 'failed'
    record.rollback.readBack = check.ok ? 'read_back' : 'mismatch'
    record.rollback.active = check.versions
    if (restore.code !== 0) record.rollback.error = restore.tail
    record.state = check.ok ? 'rolled_back' : 'rollback_failed'
    record.deploymentComplete = check.ok
    timeline(ctx, record, 'rollback', record.state, specs.join(' + '))
    writeRecord(ctx, path, record)
    if (!check.ok) {
      ctx.log(`deploy-worker: ROLLBACK NOT CONFIRMED for ${worker}: ${restore.code !== 0 ? restore.tail : 'the deployment does not show the requested versions'}. Record: ${relPath}`)
      if (/secret/i.test(restore.tail)) ctx.log('Cloudflare refuses to restore a version whose secrets changed since it was deployed; review the secrets and use `wrangler rollback` interactively if restoring old secret values is intended.')
      ctx.stdout.write(`${JSON.stringify({ state: record.state, worker, record: relPath }, null, 2)}\n`)
      return EXIT.manualAction
    }
    ctx.log(`Rolled back: ${worker} serves ${specs.join(' + ')}. Record: ${relPath}`)
    ctx.log('Bound resources (D1, KV, Durable Objects, queues) are not rolled back.')
    const probe = ctx.settings.workers[worker]?.healthProbe
    if (probe) {
      const health = await probeHealth(ctx, probe)
      record.health = health
      writeRecord(ctx, path, record)
      ctx.log(`Health probe ${health.state === 'observed_passing' ? 'passed' : 'FAILED'}: ${health.url} → ${health.status ?? health.error}`)
    }
    ctx.stdout.write(`${JSON.stringify({ state: record.state, worker, serving: target, record: relPath }, null, 2)}\n`)
    return EXIT.ok
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------------------------
// scan: every Wrangler config in the repository, its Workers and its hazards. Local files only.

async function scanCommand(ctx) {
  const listed = await ctx.runner('git', ['-C', ctx.root, 'ls-files', '-z'])
  if (listed.code !== 0) {
    ctx.log('deploy-worker: git ls-files failed.')
    return EXIT.refused
  }
  const files = listed.stdout.split('\0').filter(file => /(^|\/)wrangler\.(toml|jsonc?)$/.test(file)).sort()
  const configs = []
  for (const file of files) {
    let entry
    try {
      const config = loadWranglerConfig(join(ctx.root, file), file)
      entry = {
        config: file,
        workers: workerBlocks(config.raw).map(block => ({ env: block.env, name: block.name })),
        envRequired: environmentNames(config.raw).length > 0,
        hazards: configHazards(config, ctx.settings).map(hazard => ({ id: hazard.id, message: hazard.message })),
      }
    } catch (error) {
      entry = { config: file, error: error.message, hazards: [{ id: 'config', message: error.message }] }
    }
    configs.push(entry)
  }
  const hazardous = configs.filter(entry => entry.hazards.length)
  for (const entry of configs) {
    const names = (entry.workers ?? []).map(block => `${block.env ? `[env.${block.env}]` : 'top'}=${block.name ?? '?'}`).join(' ')
    ctx.log(`${entry.hazards.length ? 'HAZARD' : 'ok    '} ${entry.config}  ${names}`)
    for (const hazard of entry.hazards) ctx.log(`         ${hazard.id}: ${hazard.message}`)
  }
  ctx.log(`\n${configs.length} Wrangler configs, ${hazardous.length} with hazards.`)
  ctx.stdout.write(`${JSON.stringify({ configs, summary: { total: configs.length, withHazards: hazardous.length } }, null, 2)}\n`)
  return EXIT.ok
}
