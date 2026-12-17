import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { validateReplitConfig } from '../tools/replit-config.mjs'
import { checkBindings } from '../apps/platform/scripts/compile-bindings.mjs'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')
const marketingRequire = createRequire(join(root, 'apps/marketing/package.json'))
const marketingReact = marketingRequire('react')
const { renderToStaticMarkup } = marketingRequire('react-dom/server')
const { MemoryRouter } = marketingRequire('react-router')
const reactPlugin = marketingRequire('@vitejs/plugin-react')
const { createServer } = marketingRequire('vite')
const bindingPath = join(root, 'apps/platform/contracts/marketplace-bindings')
const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`
const readSnapshot = (directory, filename) => JSON.parse(readFileSync(join(directory, filename), 'utf8'))
const writeSnapshot = (directory, filename, value) => writeFileSync(join(directory, filename), JSON.stringify(value, null, 2) + '\n')
function copiedSnapshot(t) {
  const directory = mkdtempSync(join(tmpdir(), 'spine-binding-check-'))
  cpSync(bindingPath, directory, { recursive: true })
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}
function updateTestPin(directory, ...filenames) {
  const lock = readSnapshot(directory, 'snapshot-lock.json')
  for (const filename of filenames) lock.files[filename] = sha256(readFileSync(join(directory, filename)))
  writeSnapshot(directory, 'snapshot-lock.json', lock)
}
async function withProductionAppLinks({ platformUrl, workspaceUrl }, verify, { renderReact = false } = {}) {
  const env = {
    VITE_PLATFORM_APP_URL: platformUrl,
    VITE_WORKSPACE_APP_URL: workspaceUrl,
  }
  const previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  const envDir = mkdtempSync(join(tmpdir(), 'spine-app-link-env-'))
  let server
  try {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    server = await createServer({
      configFile: renderReact ? false : join(root, 'apps/marketing/vite.config.ts'),
      ...(renderReact ? { plugins: [reactPlugin()] } : {}),
      root: join(root, 'apps/marketing'),
      envDir,
      server: { middlewareMode: true },
      appType: 'custom',
      define: { 'import.meta.env.DEV': 'false' },
      ...(renderReact ? { optimizeDeps: { noDiscovery: true, include: [] } } : {}),
    })
    const { getProductAppHref } = await server.ssrLoadModule('/src/data/app-entry-links.ts')
    await verify(getProductAppHref, server)
  } finally {
    if (server) await server.close()
    rmSync(envDir, { recursive: true, force: true })
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('Replit configuration rejects HTML responses before deployment preflight', () => {
  const config = read('.replit')
  assert.deepEqual(validateReplitConfig(config), { externalPorts: 1 })
  for (const html of ['<!doctype html><html><body>Bad gateway</body></html>', '<html><head></head><body>Login</body></html>']) {
    assert.throws(() => validateReplitConfig(html), /expected TOML but received HTML/)
  }
})

test('Replit configuration has one public port and governed migrations', () => {
  const config = read('.replit')
  assert.equal((config.match(/externalPort\s*=/g) || []).length, 1)
  assert.deepEqual([...config.matchAll(/^\s*localPort\s*=\s*(\d+)\s*$/gm)].map((match) => Number(match[1])), [3000, 3001, 3002])
  assert(config.includes('localPort = 3000\nexternalPort = 80'))
  assert(config.includes('localPort = 3001'))
  assert(config.includes('localPort = 3002'))
  assert(config.includes('replitManagedMigrations = false'))
  assert(config.includes('postBuild = "node tools/replit-deploy-check.mjs"'))
  assert(!read('.replitignore').includes('.env.example'))
})

test('Marketing generates same-origin development destinations for Platform and Workspace', async (t) => {
  const previousWindow = globalThis.window
  globalThis.window = { location: { origin: 'https://marketing.example.test' } }
  const server = await createServer({
    configFile: join(root, 'apps/marketing/vite.config.ts'),
    root: join(root, 'apps/marketing'),
    server: { middlewareMode: true },
    appType: 'custom',
  })
  t.after(async () => {
    await server.close()
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })

  const { getProductAppHref } = await server.ssrLoadModule('/src/data/app-entry-links.ts')
  assert.equal(getProductAppHref('platform'), 'https://marketing.example.test/__preview/platform/#/login')
  assert.equal(getProductAppHref('workspace'), 'https://marketing.example.test/__preview/workspace/')
})

test('Marketing production links preserve valid HTTPS URLs and Platform login', async () => {
  await withProductionAppLinks({
    platformUrl: 'https://platform.example.test/console#/workspace',
    workspaceUrl: 'https://workspace.example.test/home?from=marketing#overview',
  }, getProductAppHref => {
    assert.equal(getProductAppHref('platform'), 'https://platform.example.test/console#/workspace')
    assert.equal(getProductAppHref('workspace'), 'https://workspace.example.test/home?from=marketing#overview')
  })

  await withProductionAppLinks({
    platformUrl: 'https://platform.example.test/console',
    workspaceUrl: 'https://workspace.example.test/',
  }, getProductAppHref => {
    assert.equal(getProductAppHref('platform'), 'https://platform.example.test/console#/login')
  })
})

test('Marketing production links fail closed for missing, malformed, and non-HTTPS URLs', async () => {
  for (const app of ['platform', 'workspace']) {
    for (const invalidUrl of [undefined, '', 'not a URL', 'http://insecure.example.test/']) {
      const urls = {
        platformUrl: app === 'platform' ? invalidUrl : 'https://platform.example.test/',
        workspaceUrl: app === 'workspace' ? invalidUrl : 'https://workspace.example.test/',
      }
      await withProductionAppLinks(urls, getProductAppHref => {
        const label = invalidUrl === undefined ? 'a missing URL' : JSON.stringify(invalidUrl)
        assert.equal(getProductAppHref(app), null, `${app} should reject ${label}`)
      })
    }
  }
})

test('Marketing shows unavailable Platform and Workspace cards without links', async () => {
  for (const invalidUrl of [undefined, 'not a URL']) {
    await withProductionAppLinks({
      platformUrl: invalidUrl,
      workspaceUrl: invalidUrl,
    }, async (_getProductAppHref, server) => {
      const { default: Home } = await server.ssrLoadModule('/src/pages/Home.tsx')
      const html = renderToStaticMarkup(
        marketingReact.createElement(
          MemoryRouter,
          null,
          marketingReact.createElement(Home),
        ),
      )

      for (const [app, setting] of [
        ['workspace', 'VITE_WORKSPACE_APP_URL'],
        ['platform', 'VITE_PLATFORM_APP_URL'],
      ]) {
        assert.match(
          html,
          new RegExp(`<div class="app-entry-card is-unavailable app-entry-card-${app}" aria-disabled="true">`),
          `${app} should render as a disabled non-link card`,
        )
        assert.match(
          html,
          new RegExp(`Configure ${setting} with the production app URL to enable this link\\.`),
          `${app} should explain which production setting is missing or invalid`,
        )
      }

      assert.doesNotMatch(html, /<a\b[^>]*class="app-entry-card/)
      assert.doesNotMatch(html, /class="app-entry-action"/)
    }, { renderReact: true })
  }
})

const configuredPreviewOrigin = process.env.SPINE_PREVIEW_ORIGIN?.trim().replace(/\/+$/, '')
const previewOrigin = configuredPreviewOrigin || 'http://127.0.0.1:3000'
async function assertViteWebSocketHandshake(basePath, get) {
  const client = await get(`${basePath}@vite/client`)
  const source = await client.text()
  assert.match(source, /\[vite\] connecting/, `${basePath} should serve the Vite HMR client`)
  const tokenMatch = source.match(/\bconst wsToken = ("(?:\\.|[^"])*")/)
  assert.ok(tokenMatch, `${basePath} should expose the Vite HMR handshake token`)
  const token = JSON.parse(tokenMatch[1])
  const socketUrl = new URL(basePath, previewOrigin)
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  socketUrl.searchParams.set('token', token)

  const socket = new WebSocket(socketUrl, 'vite-hmr')
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.close()
      reject(new Error(`${basePath} Vite HMR WebSocket handshake timed out`))
    }, 5_000)
    socket.addEventListener('open', () => {
      clearTimeout(timeout)
      try {
        assert.equal(socket.protocol, 'vite-hmr', `${basePath} should complete the Vite HMR protocol handshake`)
        socket.close()
        resolve()
      } catch (error) {
        socket.close()
        reject(error)
      }
    }, { once: true })
    socket.addEventListener('error', () => {
      clearTimeout(timeout)
      reject(new Error(`${basePath} Vite HMR WebSocket handshake failed`))
    }, { once: true })
  })
}

test('single-origin preview proxies preserve both app pages, module assets, and Platform health', { timeout: 15_000 }, async (t) => {
  let initialPlatformPage
  try {
    initialPlatformPage = await fetch(new URL('/__preview/platform/', `${previewOrigin}/`))
  } catch (error) {
    if (!configuredPreviewOrigin && error.cause?.code === 'ECONNREFUSED') {
      return t.skip('Start the configured preview workflow or set SPINE_PREVIEW_ORIGIN to run live proxy checks')
    }
    throw error
  }
  assert.equal(initialPlatformPage.status, 200, `Platform page returned ${initialPlatformPage.status}`)

  const get = async (path) => {
    const response = await fetch(new URL(path, `${previewOrigin}/`))
    assert.equal(response.status, 200, `${path} returned ${response.status}`)
    return response
  }

  for (const [app, basePath, title, deepRoute] of [
    ['Platform', '/__preview/platform/', 'Spine Intelligence Platform', '#/platform/module-index'],
    ['Workspace', '/__preview/workspace/', 'Spine Workspace', '#/customer-zero'],
  ]) {
    const routeSource = app === 'Platform'
      ? read('apps/platform/src/App.tsx')
      : read('apps/platform/src/workbench/WorkbenchApp.tsx')
    assert.ok(routeSource.includes(deepRoute), `${app} should restore its client-side deep route after refresh`)

    const page = app === 'Platform' ? initialPlatformPage : await get(basePath)
    assert.match(page.headers.get('content-type') ?? '', /text\/html/i, `${app} page should remain HTML`)
    const html = await page.text()
    assert.match(html, new RegExp(`<title>${title}</title>`), `${app} page title should survive the proxy`)
    const modulePath = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)]
      .map((match) => match[1])
      .find((src) => src.includes('/src/main.tsx'))
    assert.ok(modulePath, `${app} page should expose its Vite entry module`)
    assert.ok(modulePath.startsWith(basePath), `${app} module should use its same-origin preview base`)
    const module = await get(modulePath)
    assert.match(module.headers.get('content-type') ?? '', /javascript/i, `${app} module should remain JavaScript`)
    assert.match(await module.text(), /\/src\/|from\s+["']/, `${app} module should contain transformed source`)
    await assertViteWebSocketHandshake(basePath, get)

    const deepLink = `${basePath}${deepRoute}`
    const refreshedPage = await get(deepLink)
    assert.match(refreshedPage.headers.get('content-type') ?? '', /text\/html/i, `${app} deep link should refresh to HTML`)
    assert.match(await refreshedPage.text(), new RegExp(`<title>${title}</title>`), `${app} deep link should retain the app document`)

    const iconHref = html.match(/<link\b[^>]*href="([^"]*icons\/icon-192\.png)"[^>]*>/)?.[1]
    assert.ok(iconHref, `${app} document should expose its nested icon asset`)
    const iconUrl = new URL(iconHref, page.url)
    assert.ok(iconUrl.pathname.startsWith(`${basePath}icons/`), `${app} icon should resolve beneath its preview prefix`)
    const icon = await get(iconUrl.pathname)
    assert.match(icon.headers.get('content-type') ?? '', /image\/png/i, `${app} nested icon should remain an image`)
    assert.deepEqual([...new Uint8Array(await icon.arrayBuffer()).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  }

  const health = await get('/__preview/platform/api/health')
  assert.match(health.headers.get('content-type') ?? '', /application\/json/i)
  assert.equal((await health.json()).service, 'platform')
})

test('Replit documentation and project Skill cover the living-memory workflow', () => {
  for (const path of ['.replit', 'replit.md', '.agents/skills/spine-workspace/SKILL.md']) assert(existsSync(join(root, path)))
  const guide = read('replit.md')
  for (const setting of ['VITE_CLERK_PUBLISHABLE_KEY', 'DATABASE_URL', 'ONE_AUTH_JWKS_URL', 'ORGANIZATION_MEMORY_PREVIEW', 'WORKBENCH_ORIGINS']) assert(guide.includes(setting))
  assert.match(read('.replit'), /^modules = \[.*"nodejs-22"/m)
  assert(read('.replit').includes('corepack prepare pnpm@9.15.9'))
  assert(guide.includes('Development and production databases'))
  const skill = read('.agents/skills/spine-workspace/SKILL.md')
  assert(skill.includes('connector.proposed'))
  assert(skill.includes('Workbench displays the new connector'))
})

function runReplitDeployCheck(overrides = {}) {
  return spawnSync(process.execPath, ['tools/replit-deploy-check.mjs'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      VITE_PLATFORM_APP_URL: 'https://platform.example.test/',
      VITE_WORKSPACE_APP_URL: 'https://workspace.example.test/',
      ...overrides,
    },
  })
}

test('Replit deployment check validates production destinations without publishing', () => {
  const result = runReplitDeployCheck()
  assert.equal(result.status, 0, result.stderr)
  const evidence = JSON.parse(result.stdout)
  assert.equal(evidence.state, 'configuration_validated')
  assert.equal(evidence.externalPorts, 1)
  assert.equal(evidence.deploymentComplete, false)
  assert.equal(evidence.reconciled, false)
})

test('Replit deployment check rejects missing, malformed, and non-HTTPS production destinations', () => {
  for (const key of ['VITE_PLATFORM_APP_URL', 'VITE_WORKSPACE_APP_URL']) {
    for (const value of [undefined, '', 'not a URL', 'http://insecure.example.test/']) {
      const result = runReplitDeployCheck({ [key]: value })
      assert.notEqual(result.status, 0, `${key} should reject ${JSON.stringify(value)}`)
      assert.match(result.stderr, new RegExp(key))
      assert.match(result.stderr, value === undefined || value === '' ? /Missing production app destination/ : /valid HTTPS URL/)
    }
  }
})

test('living-memory schema and Workbench client use one projection contract', () => {
  for (const filename of ['0003_living_memory.sql', '0003_living_memory_pg.sql', '0004_governed_execution.sql', '0004_governed_execution_pg.sql']) {
    const migration = read(`packages/database/migrations/${filename}`)
    if (filename.startsWith('0003')) {
      assert(migration.includes('organization_profiles'))
      assert(migration.includes('organization_memory_events'))
    } else {
      assert(migration.includes('tenant_connector_bindings'))
      assert(migration.includes('governed_action_plans'))
      assert(migration.includes('sync_journal_events'))
    }
    assert(!/DROP TABLE|TRUNCATE TABLE|DELETE FROM/i.test(migration))
  }
  const client = read('apps/platform/src/workbench/memory.ts')
  assert(client.includes('/api/organization-memory/projection'))
  assert(client.includes('/api/organization-memory/connectors'))
  const auth = read('apps/platform/src/workbench/auth.tsx')
  assert(auth.includes("from '../providers/auth'"))
  assert(read('apps/platform/src/providers/auth.tsx').includes("template: 'spine-runtime'"))
  const service = read('apps/platform/api/services/organization-memory.ts')
  assert(service.includes("eventType: 'connector.proposed'"))
  // Execution ordering and replay are exercised through the actual routes in
  // apps/platform/api/governed-execution.integration.test.ts.
  const routes = read('apps/platform/api/routes/organization-memory.ts')
  assert(routes.includes("process.env.REPLIT_DEPLOYMENT !== '1'"))
})


test('host ingestion and Twin Loop Flow reuse governed memory without duplicate cycles', () => {
  const ingestion = read('apps/platform/api/services/ingestion.ts')
  assert(ingestion.includes('normalizeHostRecord'))
  assert(ingestion.includes('originEventId'))
  assert(ingestion.includes("state: 'deduplicated'"))
  assert(ingestion.includes("state: 'host_record_ingested'"))
  const twin = read('apps/platform/src/workbench/TwinActions.tsx')
  for (const control of ['Store in Spine', 'Ask your Twin', 'Assign your Twin', 'Review frozen action', 'Approve frozen action', 'Recover readback']) assert(twin.includes(control))
  // Execution ordering and replay are exercised through the actual routes in
  // apps/platform/api/governed-execution.integration.test.ts.
})


test('pinned compile-time projections retain integrity and runtime tool calling uses persisted bindings', () => {
  const compiler = read('apps/platform/scripts/compile-bindings.mjs')
  assert(!compiler.includes('/mnt/agents/output/websites/'))
  assert(compiler.includes('SPINE_MARKETPLACE_REVISION'))
  const checked = spawnSync(process.execPath, ['apps/platform/scripts/compile-bindings.mjs', '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stderr)
  const evidence = JSON.parse(checked.stdout)
  assert.equal(evidence.state, 'snapshot_verified')
  assert.equal(evidence.catalogRegenerated, false)
  assert.equal(evidence.providerReadback, 'not_observed')
  const index = JSON.parse(read('apps/platform/contracts/marketplace-bindings/index.json'))
  assert.equal(index.source.revision, 'f280b53e8f77b9182da70d585d5a7b2fe9825506')
  const resolver = read('apps/platform/api/services/governed-execution.ts')
  assert(resolver.includes('resolvePersistedBinding'))
  assert(resolver.includes("state: 'eligible_for_governed_dispatch'") === false)
  assert(resolver.includes("execution: { eligible: executionEligible }") === false)
})

test('snapshot check is read-only and independent of an external catalog path', t => {
  const directory = copiedSnapshot(t)
  const lock = readSnapshot(directory, 'snapshot-lock.json')
  const before = Object.fromEntries(Object.keys(lock.files).map(filename => [filename, readFileSync(join(directory, filename))]))
  const result = checkBindings({ directory })
  assert.equal(result.catalogRegenerated, false)
  for (const [filename, bytes] of Object.entries(before)) assert.deepEqual(readFileSync(join(directory, filename)), bytes)
  const checked = spawnSync(process.execPath, [join(root, 'apps/platform/scripts/compile-bindings.mjs'), '--check'], {
    cwd: directory, encoding: 'utf8', env: { ...process.env, SPINE_MARKETPLACE_ROOT: join(directory, 'missing-catalog'), SPINE_MARKETPLACE_REVISION: lock.catalogRevision },
  })
  assert.equal(checked.status, 0, checked.stderr)
  assert.equal(JSON.parse(checked.stdout).state, 'snapshot_verified')
})

test('independent snapshot pin rejects coordinated package and index checksum changes', t => {
  const directory = copiedSnapshot(t)
  const document = readSnapshot(directory, 'development.json')
  const index = readSnapshot(directory, 'index.json')
  document.packages[0].name = 'altered listing'
  document.checksum = sha256(JSON.stringify(document.packages))
  index.profiles[0].checksum = document.checksum
  writeSnapshot(directory, 'development.json', document)
  writeSnapshot(directory, 'index.json', index)
  assert.throws(() => checkBindings({ directory }), /Pinned snapshot drift/)
})

test('snapshot check refuses a different requested catalog revision', t => {
  const directory = copiedSnapshot(t)
  assert.throws(() => checkBindings({ directory, expectedRevision: '0'.repeat(40) }), /Requested catalog revision differs/)
})

test('snapshot check rejects authorization grants even if the file pin is refreshed', t => {
  const directory = copiedSnapshot(t)
  const document = readSnapshot(directory, 'development.json')
  document.authority.executionGranted = true
  writeSnapshot(directory, 'development.json', document)
  updateTestPin(directory, 'development.json')
  assert.throws(() => checkBindings({ directory }), /executionGranted must remain false/)
})

test('snapshot check rejects weaker runtime gates even if checksums and pins are refreshed', t => {
  const directory = copiedSnapshot(t)
  const document = readSnapshot(directory, 'development.json')
  const index = readSnapshot(directory, 'index.json')
  document.packages[0].runtimeGate.requiredLevel = 0
  document.checksum = sha256(JSON.stringify(document.packages))
  index.profiles[0].checksum = document.checksum
  writeSnapshot(directory, 'development.json', document)
  writeSnapshot(directory, 'index.json', index)
  updateTestPin(directory, 'development.json', 'index.json')
  assert.throws(() => checkBindings({ directory }), /runtime gate drift/)
})

test('catalog regeneration requires an explicit source instead of a sibling checkout fallback', () => {
  const env = { ...process.env }
  delete env.SPINE_MARKETPLACE_ROOT
  delete env.SPINE_MARKETPLACE_REVISION
  const compiled = spawnSync(process.execPath, ['apps/platform/scripts/compile-bindings.mjs', '--compile'], { cwd: root, encoding: 'utf8', env })
  assert.notEqual(compiled.status, 0)
  assert.match(compiled.stderr, /Catalog regeneration requires an explicitly authorized SPINE_MARKETPLACE_ROOT/)
})
