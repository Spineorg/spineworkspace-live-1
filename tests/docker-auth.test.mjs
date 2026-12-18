import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(join(root, path), 'utf8')
const compose = read('infra/docker/docker-compose.prod.yml')
function service(name) {
  const block = compose.split('\n  ' + name + ':\n')[1]
  assert.ok(block, name)
  return block.split(/\n  [^ ]/)[0]
}

test('the Workbench image and the Platform both receive the Clerk frontend host', () => {
  assert.match(service('workbench'), /CLERK_FRONTEND_HOST: \$\{CLERK_FRONTEND_HOST:-clerk\.spineworkspace\.com\}/)
  assert.match(service('platform').split('    environment:\n')[1], /CLERK_FRONTEND_HOST: \$\{CLERK_FRONTEND_HOST:-clerk\.spineworkspace\.com\}/)
  const image = read('infra/docker/Dockerfile.static')
  assert.match(image, /ARG CLERK_FRONTEND_HOST=clerk\.spineworkspace\.com/)
  assert.match(image, /packages\/workbench-ui\|apps\/workbench\) node infra\/docker\/workbench-headers\.mjs/)
  assert.match(image, /COPY --from=build \/repo\/infra\/docker\/nginx\.conf \/etc\/nginx\/conf\.d\/default\.conf/)
})

test('frontend images never receive server credentials', () => {
  for (const name of ['workbench', 'marketing']) {
    assert.doesNotMatch(service(name), /APP_SECRET|DATABASE_URL|env_file:|ONE_AUTH_/, name)
  }
  assert.doesNotMatch(service('platform').split('    environment:\n')[0], /APP_SECRET|DATABASE_URL/)
})

test('the Docker build context excludes environment files, keys and registry credentials', () => {
  const ignored = read('.dockerignore').split('\n')
  for (const pattern of ['**/.env', '**/.env.*', '**/*.pem', '**/*.key', '**/.npmrc', '**/.git']) {
    assert.ok(ignored.includes(pattern), pattern)
  }
})

test('Caddy reaches Compose services by DNS name and container port', () => {
  const caddy = read('infra/selfhosted/Caddyfile')
  assert.doesNotMatch(caddy, /reverse_proxy localhost:/)
  for (const target of ['workbench:80', 'marketing:80', 'platform:3000', 'gateway:4101', 'one-auth:4102', 'mcp-connector:4107']) {
    assert.ok(caddy.includes('reverse_proxy ' + target), target)
  }
})

test('a dry run has no side effects and configuration validation precedes compose up', t => {
  const temp = mkdtempSync(join(tmpdir(), 'spine-deploy-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const stub = join(temp, 'docker')
  writeFileSync(stub, '#!/bin/sh\necho "$@"\ncase "$*" in *config*) exit "$CHECK_STATUS";; esac\n', { mode: 0o700 })
  const run = (execute, status) => spawnSync('sh', ['infra/hooks/deploy.sh'], {
    cwd: root, encoding: 'utf8',
    env: { PATH: temp + ':/usr/bin:/bin', RUN_DEPLOY: execute, DEPLOY_TARGET: 'docker', SPINE_COMPOSE_ENV_FILE: stub, CHECK_STATUS: status },
  })
  assert.doesNotMatch(run('0', '0').stdout, /compose/)
  const denied = run('1', '1')
  assert.equal(denied.status, 1)
  assert.doesNotMatch(denied.stdout, / up /)
  const allowed = run('1', '0')
  assert.equal(allowed.status, 0)
  assert.match(allowed.stdout, /--env-file .* config --quiet[\s\S]+ up -d --build/)
})

test('only the Workbench build adds the configured Clerk host to the Nginx script policy', t => {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-header-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'infra/docker'), { recursive: true })
  mkdirSync(join(dir, 'contracts'))
  for (const path of ['infra/docker/nginx.conf', 'infra/docker/workbench-headers.mjs', 'contracts/clerk-policy.mjs']) {
    copyFileSync(join(root, path), join(dir, path))
  }
  const configure = host => spawnSync(process.execPath, ['infra/docker/workbench-headers.mjs'], { cwd: dir, env: { CLERK_FRONTEND_HOST: host } })
  assert.notEqual(configure('example.com; injected').status, 0)
  assert.equal(configure('clerk.example.com').status, 0)
  const nginx = readFileSync(join(dir, 'infra/docker/nginx.conf'), 'utf8')
  assert.match(nginx, /script-src 'self' https:\/\/clerk\.example\.com /)
  assert.match(nginx, /worker-src 'self' blob:/)
  assert.doesNotMatch(read('infra/docker/nginx.conf'), /clerk\.example\.com/)
})
