import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const source = readFileSync(join(root, 'infra/docker/.env.sandbox.example'), 'utf8')
const plan = {
  version: 'spine-sandbox.v1',
  profile: 'development',
  target: 'docker-dev',
  state: 'dry_run',
  deploymentComplete: false,
  reconciled: false,
  planHash: `sha256:${createHash('sha256').update(source).digest('hex')}`,
  runtime: {
    node: '22+',
    packageManager: 'pnpm@9.15.9',
    database: 'mysql:8.4',
    deployment: 'local-only',
    public: false,
  },
  evidence: {
    database: 'declared',
    oneAuth: 'not_configured',
    modelProviders: 'not_configured',
    provisioning: 'not_configured',
    gatewayHealth: 'not_observed',
    independentReadback: 'not_observed',
  },
  hooks: ['scope', 'preinstall', 'build', 'test', 'evidence', 'predeploy', 'deploy', 'verify', 'postdeploy', 'readback', 'audit', 'notify'],
}
writeFileSync(join(root, 'release/sandbox.json'), JSON.stringify(plan, null, 2) + '\n')
console.log(JSON.stringify(plan, null, 2))
