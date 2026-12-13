import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const config = JSON.parse(readFileSync(join(root, 'infra/deploy/profiles.json'), 'utf8'))
const hookMap = JSON.parse(readFileSync(join(root, 'infra/hooks/hooks.json'), 'utf8')).hooks
const args = process.argv.slice(2)
const valueFor = (flag, fallback) => {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : fallback
}
const profile = valueFor('--profile', process.env.RUNTIME_PROFILE || 'development')
const targetArg = valueFor('--target')
const check = args.includes('--check')
const execute = process.env.RUN_DEPLOY === '1'
const profileConfig = config.profiles[profile]
if (!profileConfig) throw new Error(`Unknown runtime profile: ${profile}`)
const target = targetArg || process.env.DEPLOY_TARGET || profileConfig.defaultTarget
if (!profileConfig.allowedTargets.includes(target)) throw new Error(`Target ${target} is not allowed for ${profile}`)
if (!config.targets[target]) throw new Error(`Unknown deployment target: ${target}`)
const planHash = `sha256:${createHash('sha256').update(`${config.version}:${profile}:${target}`).digest('hex')}`
const correlationId = `deploy_${profile}_${planHash.slice(7, 15)}`
const stages = config.stages.map(stage => ({
  stage,
  hook: hookMap[stage],
  state: execute ? 'executed' : 'declared',
  evidence: stage === 'readback' ? 'not_observed' : stage === 'verify' ? 'not_observed' : 'declaration_only',
}))
const plan = {
  version: 'spine-deploy-flow.v1',
  profile,
  environment: profileConfig.environment,
  target,
  runtime: config.targets[target],
  planHash,
  correlationId,
  state: execute ? 'executed_unverified' : 'dry_run',
  deploymentComplete: false,
  reconciled: false,
  approval: profileConfig.deploymentApproval,
  readback: profileConfig.readback,
  stages,
  evidencePolicy: config.evidencePolicy,
}
const path = join(root, `release/deploy-${profile}.json`)
const content = JSON.stringify(plan, null, 2) + '\n'
if (check && existsSync(path) && readFileSync(path, 'utf8') !== content) throw new Error(`Deployment flow drift: ${profile}. Run node tools/deploy.mjs --profile ${profile} --target ${target}`)
if (check && !existsSync(path)) throw new Error(`Missing deployment plan: ${path}`)
if (!check) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

if (execute) {
  for (const stage of stages) {
    const result = spawnSync('/bin/sh', [stage.hook], {
      cwd: root,
      env: { ...process.env, RUNTIME_PROFILE: profile, DEPLOY_TARGET: target, DEPLOY_CORRELATION_ID: correlationId },
      stdio: 'inherit',
    })
    if (result.status !== 0) {
      console.error(JSON.stringify({ state: 'failed', stage: stage.stage, deploymentComplete: false, reconciled: false }, null, 2))
      process.exit(result.status || 1)
    }
  }
}
console.log(JSON.stringify(plan, null, 2))
