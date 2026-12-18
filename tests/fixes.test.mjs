import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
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

test('secret binding writes one private file per environment and keeps operator tokens out of production', async () => {
  const { composeEnvironment, composeVariables, envFile, writePrivateFile } = await import('../tools/bind-secrets.mjs')
  const secrets = [
    { secretKey: 'DATABASE_URL', secretValue: 'mysql://spine:db-password@db.internal:3306/spine' },
    { secretKey: 'JWKS_URL', secretValue: 'https://auth.example.test/jwks' },
    { secretKey: 'BETTER_AUTH_SECRET', secretValue: 'auth-secret' },
    { secretKey: 'GH_TOKEN', secretValue: 'github-token' },
    { secretKey: 'CLOUDFLARE_API_TOKEN', secretValue: 'operator-token' },
    { secretKey: 'SPINE_GATEWAY_URL', secretValue: 'https://gateway.example.test' },
    { secretKey: 'PLATFORM_EXECUTION_URL', secretValue: 'https://platform.example.test/execute' },
    { secretKey: 'PLATFORM_BILLING_URL', secretValue: 'https://platform.example.test/billing' },
    { secretKey: 'CLERK_PUBLISHABLE_KEY', secretValue: 'pk_test_fixture' },
  ]
  const development = composeEnvironment(secrets, 'dev')
  assert.equal(development.path, 'apps/platform/.env')
  assert.equal(development.settings.RUNTIME_PROFILE, 'development')
  assert.equal(development.settings.DATABASE_URL, 'mysql://spine:db-password@db.internal:3306/spine')
  assert.equal(development.settings.ONE_AUTH_JWKS_URL, 'https://auth.example.test/jwks')
  assert.equal(development.settings.GITHUB_TOKEN, 'github-token')
  assert.equal(development.settings.MYSQL_USER, 'spine')
  assert.equal(development.settings.MYSQL_DATABASE, 'spine')
  assert.equal(development.settings.APP_SECRET, 'auth-secret')

  const compose = composeVariables(read('infra/docker/docker-compose.prod.yml'))
  const production = composeEnvironment(secrets, 'prod', compose)
  assert.equal(production.path, 'infra/docker/.env.production')
  assert.equal(production.settings.RUNTIME_PROFILE, 'external')
  assert.equal(production.settings.SPINE_GATEWAY_URL, 'https://gateway.example.test')
  assert.equal(production.settings.VITE_CLERK_PUBLISHABLE_KEY, 'pk_test_fixture')
  assert.equal(production.settings.MYSQL_PASSWORD, 'db-password')
  for (const key of ['GITHUB_TOKEN', 'CLOUDFLARE_API_TOKEN', 'APP_SECRET']) assert.equal(production.settings[key], undefined, key)
  assert.throws(() => composeEnvironment(secrets.filter(item => item.secretKey !== 'SPINE_GATEWAY_URL'), 'prod', compose), /Missing production settings: .*SPINE_GATEWAY_URL/)
  assert.throws(() => composeEnvironment([...secrets, { secretKey: 'CLERK_PUBLISHABLE_KEY', secretValue: 'pk_test_other' }], 'dev'), /Conflicting secret name/)
  assert.throws(() => composeEnvironment(secrets.map(item => item.secretKey === 'CLERK_PUBLISHABLE_KEY' ? { ...item, secretValue: 'sk_live_wrong' } : item), 'dev'), /Clerk publishable key/)
  assert.throws(() => composeEnvironment(secrets, 'staging'), /Expected dev or prod/)

  assert.equal(envFile({ A: 'x #$y' }), "A='x #$y'\n")
  for (const bad of ['a\nB=c', "it's", 'trailing\\']) assert.throws(() => envFile({ A: bad }), /Unsupported environment file value/)

  const dir = mkdtempSync(join(tmpdir(), 'spine-bind-'))
  try {
    writePrivateFile(dir, 'infra/docker/.env.production', "A='1'\n")
    assert.equal(statSync(join(dir, 'infra/docker/.env.production')).mode & 0o777, 0o600)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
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
