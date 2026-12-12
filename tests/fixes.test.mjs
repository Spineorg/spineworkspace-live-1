import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')

test('node containers have a runtime start command and required assets', () => {
  const dockerfile = read('infra/docker/Dockerfile.node')
  assert(dockerfile.includes('ENV START_COMMAND=${START_COMMAND}'))
  assert(dockerfile.includes('apps/platform/contracts/marketplace-bindings'))
  assert(dockerfile.includes('packages/database/migrations'))
  assert(dockerfile.includes('ENV SPINE_MONOREPO_ROOT=/app'))
})

test('health endpoints and SPA fallback are real deployment contracts', () => {
  const boot = read('apps/platform/api/boot.ts')
  assert(boot.includes('app.get("/health"'))
  assert(boot.includes('app.get("/health/ready"'))
  assert(boot.includes('status: observedAt ? "healthy" : "not_observed"'))
  const nginx = read('infra/docker/nginx.conf')
  assert(nginx.includes('try_files $uri $uri/ /index.html'))
})

test('Droplet uses authenticated source archives and restricted SSH', () => {
  const cloudInit = read('infra/digitalocean/cloud-init.yaml')
  assert(!cloudInit.includes('git clone'))
  assert(cloudInit.includes('source_archive_url'))
  assert(cloudInit.includes('infra/docker/.env.production'))
  const droplet = read('infra/digitalocean/droplet.tf')
  assert(droplet.includes('variable "source_archive_url"'))
  assert(droplet.includes('source_addresses = [var.admin_cidr]'))
})

test('development secret binding uses the selected Infisical environment', () => {
  const source = read('tools/bind-secrets.mjs')
  assert(source.includes('getSecrets({ token, projectId, environment })'))
  assert(!source.includes("environment: 'prod' }"))
  assert(source.includes("RUNTIME_PROFILE: environment === 'dev' ? 'development' : 'external'"))
})

test('AWS database credentials use Secrets Manager and Cloudflare validates placeholders', () => {
  const aws = read('infra/aws/main.tf')
  assert(aws.includes('aws_secretsmanager_secret_version'))
  assert(aws.includes('valueFrom = aws_secretsmanager_secret_version.database_url.arn'))
  assert(!aws.includes('{ name = "DATABASE_URL", value ='))
  const validator = read('tools/cloudflare-validate.mjs')
  assert(validator.includes('RUN_CLOUDFLARE_DEPLOY'))
  assert(validator.includes('configuration_required'))
})

test('onboarding persistence is idempotent and does not require a database', () => {
  const store = read('apps/platform/api/services/onboarding-store.ts')
  assert(store.includes('ON DUPLICATE KEY UPDATE'))
  assert(store.includes('createOnboardingStore'))
  const service = read('apps/platform/api/services/onboarding.ts')
  assert(service.includes('await getStore().get'))
  assert(service.includes('await getStore().put'))
})


test('sandbox templates are tracked and Composio sync parses', () => {
  for (const path of ['infra/docker/.env.sandbox.example', 'infra/docker/.env.cloud-sandbox.example']) {
    const tracked = spawnSync('git', ['ls-files', '--error-unmatch', path], { cwd: root, encoding: 'utf8' })
    assert.equal(tracked.status, 0, `${path} must be available in a fresh clone`)
  }
  const syntax = spawnSync(process.execPath, ['--check', join(root, 'tools/composio-sync.mjs')], { encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)
})
