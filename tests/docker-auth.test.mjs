import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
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

test('both Vite apps get public configuration and only the API gets server credentials', () => {
  const frontend = service('workbench')
  const platform = service('platform')
  for (const block of [frontend, platform]) assert.match(block, /VITE_CLERK_PUBLISHABLE_KEY: \$\{VITE_CLERK_PUBLISHABLE_KEY:\?/)
  assert.match(read('infra/docker/Dockerfile.static'), /ARG VITE_CLERK_PUBLISHABLE_KEY/)
  assert.match(read("infra/docker/Dockerfile.static"), /COPY packages\/types\/src\/customer-zero.ts /)
  assert.match(frontend, /VITE_PLATFORM_API_URL:/)
  assert.doesNotMatch(frontend + service('marketing'), /APP_SECRET|DATABASE_URL|env_file:|ONE_AUTH_/)
  const runtime = platform.split('    environment:\n')[1]
  for (const name of ['APP_ID','APP_SECRET','DATABASE_URL','ONE_AUTH_JWKS_URL','ONE_AUTH_ISSUER','ONE_AUTH_AUDIENCE','WORKBENCH_ORIGINS']) {
    assert.ok(runtime.includes(name+':'), name)
  }
  assert.match(runtime, /ONBOARDING_PERSISTENCE: mysql/);
  assert.match(runtime, /CLERK_FRONTEND_HOST:/);
  assert.doesNotMatch(platform.split('    environment:\n')[0], /APP_SECRET|DATABASE_URL/)
  for(const name of ['platform','spine-fabric','mcp-connector']) assert.match(service(name), /ONE_AUTH_JWKS_URL: \$\{ONE_AUTH_JWKS_URL:\?/)
})

test('node service builds contain the shared runtime and build workspace dependencies', () => {
  const docker = read('infra/docker/Dockerfile.node')
  assert.match(docker, /COPY services\/shared /)
  assert.match(docker, /COPY services\/mcp-connector\/contracts /)
  assert.match(docker, /PACKAGE_DIR\}\}\.\.\./)
  assert.doesNotMatch(docker, /COPY .*\.env.example/)
  assert.ok(JSON.parse(read('services/shared/package.json')).dependencies['@hono/node-server'])
  assert.match(read('.dockerignore'), /\*\*\/\.env\*/)
})

test('Caddy reaches Compose services by DNS name and container port', () => {
  const caddy = read('infra/selfhosted/Caddyfile')
  assert.doesNotMatch(caddy,/reverse_proxy localhost:/)
  for (const target of ['workbench:80','marketing:80','platform:3000','gateway:4101','one-auth:4102','mcp-connector:4107']) {
    assert.ok(caddy.includes('reverse_proxy '+target),target)
  }
})

test('dry run has no side effects and production config validation precedes compose up', t => {
  const temp = mkdtempSync(join(tmpdir(), 'spine-deploy-'))
  t.after(() => rmSync(temp, {recursive:true, force:true}))
  const stub = join(temp,'docker')
  writeFileSync(stub, '#!/bin/sh\necho "$@"\ncase "$*" in *config*) exit "$CHECK_STATUS";; esac\n', {mode:0o700})
  const run = (execute, status) => spawnSync('sh', ['infra/hooks/deploy.sh'], {cwd:root, encoding:'utf8',env:{PATH:temp+':/usr/bin:/bin',RUN_DEPLOY:execute,DEPLOY_TARGET:'docker',SPINE_COMPOSE_ENV_FILE:stub,CHECK_STATUS:status}})
  assert.doesNotMatch(run('0','0').stdout, /compose/)
  const denied = run('1','1')
  assert.equal(denied.status,1)
  assert.doesNotMatch(denied.stdout,/ up /)
  const allowed = run('1','0')
  assert.equal(allowed.status,0)
  assert.match(allowed.stdout,/--env-file .* config --quiet[\s\S]+ up -d --build/)
})

test('Infisical binding keeps server secrets private and never replaces production with development', t => {
  const temp = mkdtempSync(join(tmpdir(), 'spine-bind-'))
  t.after(() => rmSync(temp, {recursive:true, force:true}))
  mkdirSync(join(temp,'tools'))
  mkdirSync(join(temp,'packages/secrets/dist'),{recursive:true})
  copyFileSync(join(root,'tools/bind-secrets.mjs'),join(temp,'tools/bind-secrets.mjs'))
  writeFileSync(join(temp,'package.json'), '{"type":"module"}')
  const fake = {
    APP_ID: 'platform', APP_SECRET: 'test-only #$literal', MYSQL_ROOT_PASSWORD: 'test-root', MYSQL_PASSWORD:'test-user',MYSQL_USER:'spine', MYSQL_DATABASE:'spine_external',
    DATABASE_URL: 'mysql://spine:test-user@database:3306/spine_external', CLERK_PUBLISHABLE_KEY:'pk_test_fixture',
    CLERK_JWKS_URL:'https://issuer.example/jwks', CLERK_ISSUER:'https://issuer.example', SPINE_GATEWAY_URL:'https://gateway.example',
    PLATFORM_EXECUTION_URL:'https://platform.example/execute', PLATFORM_BILLING_URL:'https://platform.example/billing',
    CLOUDFLARE_API_TOKEN:'omit-me', GITHUB_TOKEN:'omit-me', UNRELATED_SECRET:'omit-me'
  }
  const run = (profile, values) => {
    writeFileSync(join(temp,'packages/secrets/dist/index.js'), 'export async function getSecrets({environment}) { if (environment !== process.env.INFISICAL_ENVIRONMENT) throw Error("profile"); return '+JSON.stringify(Object.entries(values).map(([secretKey,secretValue])=>({secretKey,secretValue})))+' }')
    return spawnSync(process.execPath,['tools/bind-secrets.mjs'],{cwd:temp,encoding:'utf8',env:{RUN_SECRET_BIND:'1',INFISICAL_TOKEN:'fixture',INFISICAL_ENVIRONMENT:profile}})
  }
  const prod = run('prod',fake)
  assert.equal(prod.status,0,prod.stderr)
  assert.doesNotMatch(prod.stdout,/test-only|test-root|omit-me/)
  const path = join(temp,'infra/docker/.env.production')
  const body = readFileSync(path,'utf8')
  assert.equal(statSync(path).mode & 0o777,0o600)
  assert.match(body,/APP_SECRET='test-only #\$literal'/)
  assert.match(body,/ONE_AUTH_JWKS_URL=.*issuer.example/)
  assert.match(body,/VITE_CLERK_PUBLISHABLE_KEY=.*pk_test_fixture/)
  assert.doesNotMatch(body,/omit-me|local-preview-secret/)
  assert.notEqual(run('prod',{...fake,APP_SECRET:''}).status,0)
  assert.notEqual(run('prod',{...fake,APP_SECRET:'bad\nOTHER=value'}).status,0)
  assert.equal(run('dev',{...fake,APP_SECRET:'other'}).status,0)
  assert.equal(readFileSync(path,'utf8'),body)
  assert.match(readFileSync(join(temp,'apps/platform/.env'),'utf8'),/RUNTIME_PROFILE=.*development/)
})

test('only the Workbench build adds the configured Clerk hostname to the script policy', t => {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-header-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir, 'infra/docker'),{recursive:true})
  mkdirSync(join(dir, 'contracts'))
  for (const path of ['infra/docker/nginx.conf','infra/docker/workbench-headers.mjs','contracts/clerk-policy.mjs']) {
    copyFileSync(join(root,path),join(dir,path))
  }
  const configure = host => spawnSync(process.execPath,['infra/docker/workbench-headers.mjs'],{cwd:dir,env:{CLERK_FRONTEND_HOST:host}})
  assert.notEqual(configure("example.com; injected").status,0)
  assert.equal(configure("clerk.example.com").status,0)
  const nginx = readFileSync(join(dir,'infra/docker/nginx.conf'),'utf8')
  assert.match(nginx,/script-src 'self' https:\/\/clerk\.example\.com /)
  assert.match(nginx,/worker-src 'self' blob:/)
  assert.doesNotMatch(read('infra/docker/nginx.conf'),/clerk\.example\.com/)
})

test('the sandbox check distinguishes SSH and Git errors and only refreshes on request', t => {
  const temp = mkdtempSync(join(tmpdir(), 'spine-ssh-'))
  t.after(() => rmSync(temp, {recursive:true, force:true}))
  const script = (name, body) => writeFileSync(join(temp,name),'#!/bin/sh\n'+body+'\n',{mode:0o700})
  script('sbx', 'echo "$@" >> "$HOME/trace"')
  script('ssh', 'if [ "$1" = "-G" ]; then echo "hostname $HOST"; exit; fi\nif [ "$MODE" = offline ]; then exit 255; fi\nsh -s')
  script('git', 'case "$*" in *"remote get-url"*) echo git@github.com:SpineInnovTech/spineworkspace-live-1.git;; *ls-remote*) [ "$MODE" != denied ];; esac')
  const check = (mode,args=[],host='sandbox.example') => spawnSync('/bin/sh',['tools/check-cloud-sandbox.sh',...args],{
    cwd:root, encoding:'utf8',env:{PATH:temp+':/usr/bin:/bin',HOME:temp,MODE:mode,HOST:host}
  })
  assert.equal(check('ok').status,0)
  assert.equal(check('denied').status,4)
  assert.equal(check('offline').status,255)
  assert.equal(check('ok',[],'sbx_cloud').status,2)
  assert.equal(check('ok',['--refresh','-oFoo']).status,2)
  assert.equal(check('ok',['--refresh','sbx_example']).status,0)
  assert.equal(readFileSync(join(temp,'trace'),'utf8'),'--cloud ls\n--cloud setup ssh\n')
})

test('the Platform image includes every manifest imported by Service Management', () => {
  const image = read('infra/docker/Dockerfile.node')
  const imports = read('apps/platform/api/services/service-management.ts')
  const manifests = Array.from(imports.matchAll(/from ["'][.\/]+(services\/[\w-]+\/service\.json)["']/g), match => match[1])
  assert.ok(manifests.length > 0)
  for (const path of manifests) assert.ok(image.includes('COPY ' + path + ' ' + path), path)
})
