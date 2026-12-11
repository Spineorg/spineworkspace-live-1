import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const source = readFileSync(join(root, 'infra/docker/.env.cloud-sandbox.example'), 'utf8')
const digitalOcean = readFileSync(join(root, 'infra/digitalocean/sandbox.yaml'), 'utf8')
const cloudflare = readFileSync(join(root, 'infra/cloudflare/wrangler.sandbox.toml'), 'utf8')
const plan = {
  version: 'spine-cloud-sandbox.v1',
  profile: 'development',
  target: 'digitalocean-dev',
  state: 'dry_run',
  publicPreview: false,
  deploymentComplete: false,
  reconciled: false,
  planHash: `sha256:${createHash('sha256').update(source + digitalOcean + cloudflare).digest('hex')}`,
  runtime: {
    node: '22+',
    packageManager: 'pnpm@9.15.9',
    database: 'managed-mysql-development',
    public: false,
    production: false,
  },
  evidence: {
    database: 'declared',
    oneAuth: 'not_configured',
    modelProviders: 'not_configured',
    provisioning: 'not_configured',
    gatewayHealth: 'not_observed',
    independentReadback: 'not_observed',
  },
  deployment: {
    digitalOcean: 'infra/digitalocean/sandbox.yaml',
    cloudflare: 'infra/cloudflare/wrangler.sandbox.toml',
    dryRunByDefault: true,
    publishRequiresExplicitApproval: true,
  },
}
writeFileSync(join(root, 'release/cloud-sandbox.json'), JSON.stringify(plan, null, 2) + '\n')
console.log(JSON.stringify(plan, null, 2))
