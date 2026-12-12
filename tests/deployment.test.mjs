import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const config = JSON.parse(readFileSync(join(root, 'infra/deploy/profiles.json'), 'utf8'))
const hooks = JSON.parse(readFileSync(join(root, 'infra/hooks/hooks.json'), 'utf8')).hooks

test('all runtime profiles have complete deployment flows and valid targets', () => {
  for (const profile of ['development', 'customer_zero', 'external']) {
    const current = config.profiles[profile]
    assert(current)
    assert(current.allowedTargets.includes(current.defaultTarget))
    assert(current.readback)
    assert(current.environment)
    for (const stage of config.stages) assert(hooks[stage])
  }
})

test('every build hook exists and deployment remains unverified by default', () => {
  for (const stage of config.stages) assert(existsSync(join(root, hooks[stage])))
  for (const profile of ['development', 'customer_zero', 'external']) {
    const plan = JSON.parse(readFileSync(join(root, `release/deploy-${profile}.json`), 'utf8'))
    assert.equal(plan.deploymentComplete, false)
    assert.equal(plan.reconciled, false)
    assert.equal(plan.state, 'dry_run')
    assert.equal(plan.evidencePolicy.secretValuesNeverLogged, true)
  }
})

test('Composio is not registered as a compute runtime', () => {
  assert.equal(config.targets.composio.compute, false)
  assert.equal(config.targets.composio.runtime, 'integration-oauth')
})

test('every pnpm run in a service or app script names a script that exists where it runs', () => {
  const scriptsIn = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts ?? {}
  const missing = []
  let checked = 0
  for (const group of ['services', 'apps']) {
    for (const name of readdirSync(join(root, group))) {
      const dir = join(root, group, name)
      if (!existsSync(join(dir, 'package.json'))) continue
      for (const [script, command] of Object.entries(scriptsIn(dir))) {
        for (const part of command.split(/&&|\|\||[;|]/)) {
          const words = part.trim().split(/\s+/)
          const pnpm = words.findIndex(word => /^pnpm(@\S+)?$/.test(word))
          const run = words.indexOf('run', pnpm)
          if (pnpm < 0 || run < 0) continue
          // `pnpm --dir ../.. run x` runs the root script x; `pnpm run x` runs the package's own script x.
          let target = dir
          for (let i = pnpm + 1; i < run; i++) {
            if (words[i] === '--dir' || words[i] === '-C') target = resolve(dir, words[++i])
            else if (words[i].startsWith('--dir=')) target = resolve(dir, words[i].slice('--dir='.length))
          }
          checked++
          if (!Object.hasOwn(scriptsIn(target), words[run + 1])) {
            missing.push(`${group}/${name} "${script}" runs "${words[run + 1]}", absent from ${relative(root, target) || 'the root'} package.json`)
          }
        }
      }
    }
  }
  assert(checked > 0, 'no pnpm run references found')
  assert.deepEqual(missing, [], `${missing.length} pnpm run reference(s) name a missing script:\n${missing.join('\n')}`)
})

test('each release includes the Service Management screen, API, package and endpoint contract', () => {
  const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))
  for (const profile of ['development', 'customer_zero', 'external']) {
    const release = read('release/' + profile + '.json')
    const paths = release.packages.map(item => item.path)
    for (const path of ['apps/service-management','services/service-management-api','packages/service-management']) {
      assert(paths.includes(path), profile + ' is missing ' + path)
    }
    for (const key of ['serviceManagementEndpoints','serviceManagementWorker','serviceManagementMigration']) {
      assert.match(release.evidence[key], /^sha256:[a-f0-9]{64}$/)
    }
    assert.equal(release.publication.runtime.observed, false)
  }
})
