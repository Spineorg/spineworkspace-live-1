import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { validateReplitConfig } from '../tools/replit-config.mjs'
import { checkBindings } from '../apps/platform/scripts/compile-bindings.mjs'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')
const marketingRequire = createRequire(join(root, 'apps/marketing/package.json'))
const marketingReact = marketingRequire('react')
const { renderToStaticMarkup } = marketingRequire('react-dom/server')
const { MemoryRouter } = marketingRequire('react-router')
const reactPlugin = marketingRequire('@vitejs/plugin-react').default
const { build, createServer, preview } = marketingRequire('vite')
const { runReplitDeployCheck: checkReplitDeployment } = await import('../tools/replit-deploy-check.mjs')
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
function createServiceWorkerRuntime(source, { baseUrl, version, cachesByName, offline = false }) {
  const handlers = new Map()
  const workerUrl = new URL('sw.js', baseUrl)
  const resolveKey = request => new URL(typeof request === 'string' ? request : request.url, workerUrl).href
  const responseFor = async request => {
    if (offline) throw new Error('Network unavailable')
    const url = new URL(resolveKey(request))
    const file = url.pathname.endsWith('/index.html') || url.pathname.endsWith('/') ? 'app shell' :
      url.pathname.endsWith('/manifest.webmanifest') ? 'manifest' :
      url.pathname.includes('/icons/') ? 'icon' :
      url.pathname.includes('/assets/') ? 'nested asset' : 'resource'
    return new Response(`${version} ${file}: ${url.pathname}`, { status: 200 })
  }
  const cacheStorage = {
    async open(name) {
      if (!cachesByName.has(name)) cachesByName.set(name, new Map())
      const entries = cachesByName.get(name)
      return {
        async addAll(requests) {
          for (const request of requests) {
            const response = await responseFor(request)
            if (!response.ok) throw new Error(`Unable to precache ${request}`)
            entries.set(resolveKey(request), response.clone())
          }
        },
        async put(request, response) {
          entries.set(resolveKey(request), response.clone())
        },
        async match(request) {
          return entries.get(resolveKey(request))?.clone()
        },
      }
    },
    async keys() {
      return [...cachesByName.keys()]
    },
    async delete(name) {
      return cachesByName.delete(name)
    },
    async match(request) {
      const key = resolveKey(request)
      for (const entries of cachesByName.values()) {
        if (entries.has(key)) return entries.get(key).clone()
      }
      return undefined
    },
  }
  const self = {
    location: workerUrl,
    registration: { scope: baseUrl },
    clients: { claim: async () => {} },
    addEventListener(type, handler) {
      handlers.set(type, handler)
    },
    skipWaiting: async () => {},
  }
  runInNewContext(source, {
    self,
    caches: cacheStorage,
    fetch: responseFor,
    URL,
  })
  return {
    async dispatch(type, request) {
      let pending
      const event = {
        request,
        waitUntil(promise) {
          pending = promise
        },
        respondWith(promise) {
          pending = promise
        },
      }
      handlers.get(type)(event)
      return pending
    },
  }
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

test('Marketing keeps unavailable app choices readable at mobile widths', async () => {
  const stylesheet = read('apps/marketing/src/index.css')
  const mobileRules = stylesheet.match(/@media \(max-width: 599px\) \{([\s\S]*?)\n\}/)?.[1] || ''
  assert.match(mobileRules, /\.app-entry-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/)
  assert.match(mobileRules, /\.app-entry-card\s*\{\s*min-height:\s*0;\s*padding:\s*18px;/)
  assert.match(stylesheet, /\.app-entry-card\.is-unavailable\s*\{\s*cursor:\s*not-allowed;\s*\}/)
  assert.doesNotMatch(stylesheet.match(/\.app-entry-card\.is-unavailable\s*\{([^}]*)\}/)?.[1] || '', /opacity:/)
  assert.match(stylesheet, /\.app-entry-unavailable\s*\{[\s\S]*?font-size:\s*0\.8125rem;[\s\S]*?font-weight:\s*600;/)

  const destinations = [
    [undefined, undefined],
    ['not a URL', 'not a URL'],
    [undefined, 'https://workspace.example.test/'],
    ['https://platform.example.test/', 'not a URL'],
  ]
  for (const [platformUrl, workspaceUrl] of destinations) {
    await withProductionAppLinks({
      platformUrl,
      workspaceUrl,
    }, async (getProductAppHref, server) => {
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
        const title = app === 'workspace' ? 'Open Workspace' : 'Configure Platform'
        assert.match(html, new RegExp(`<h3 id="app-entry-${app}-title">${title}</h3>`), `${app} title should remain visible`)
        if (getProductAppHref(app) === null) {
          assert.match(
            html,
            new RegExp(`<div class="app-entry-card is-unavailable app-entry-card-${app}" role="group" aria-disabled="true" aria-labelledby="app-entry-${app}-title" aria-describedby="app-entry-${app}-unavailable">`),
            `${app} should expose a labeled, disabled group without link semantics`,
          )
          assert.match(
            html,
            new RegExp(`<span id="app-entry-${app}-unavailable" class="app-entry-unavailable">Configure ${setting} with the production app URL to enable this link\\.</span>`),
            `${app} should associate a visible explanation of the missing or invalid production setting`,
          )
        } else {
          assert.match(
            html,
            new RegExp(`<a class="app-entry-card app-entry-card-${app}" href="https:`),
            `${app} should remain available when its sibling destination is unavailable`,
          )
        }
      }

      if (getProductAppHref('platform') === null && getProductAppHref('workspace') === null) {
        assert.doesNotMatch(html, /<a\b[^>]*class="app-entry-card/)
        assert.doesNotMatch(html, /class="app-entry-action"/)
      }
    }, { renderReact: true })
  }
})

test('production builds keep nested assets and direct routes under each preview prefix', { timeout: 300_000 }, async () => {
  const build = spawnSync('npx', [
    '--yes',
    '--package=node@22',
    '--package=pnpm@9.15.9',
    '-c',
    'PLATFORM_DEV_BASE=/__preview/platform/ pnpm --filter @spineworkspace/platform build && WORKSPACE_DEV_BASE=/__preview/workspace/ pnpm --filter @spineworkspace/workbench-ui build',
  ], {
    cwd: root,
    encoding: 'utf8',
    timeout: 240_000,
    maxBuffer: 10 * 1024 * 1024,
  })
  assert.equal(build.status, 0, `Production builds failed:\n${build.stdout}\n${build.stderr}`)

  const servers = []
  try {
    for (const [app, basePath, baseVariable, title, deepRoute, configFile] of [
      ['Platform', '/__preview/platform/', 'PLATFORM_DEV_BASE', 'Spine Intelligence Platform', '#/platform/module-index', 'apps/platform/vite.config.cjs'],
      ['Workspace', '/__preview/workspace/', 'WORKSPACE_DEV_BASE', 'Spine Workspace', '#/customer-zero', 'packages/workbench-ui/vite.config.ts'],
    ]) {
      const previousBase = process.env[baseVariable]
      process.env[baseVariable] = basePath
      let server
      try {
        server = await preview({
          root: join(root, app === 'Platform' ? 'apps/platform' : 'packages/workbench-ui'),
          configFile: join(root, configFile),
          preview: { host: '127.0.0.1', port: 0, strictPort: true },
        })
      } finally {
        if (previousBase === undefined) delete process.env[baseVariable]
        else process.env[baseVariable] = previousBase
      }
      servers.push(server)

      const address = server.httpServer.address()
      assert.ok(address && typeof address === 'object', `${app} production preview should listen on an assigned port`)
      const origin = `http://127.0.0.1:${address.port}`
      const appUrl = new URL(basePath, origin)
      const page = await fetch(appUrl)
      assert.equal(page.status, 200, `${app} production page returned ${page.status}`)
      assert.match(page.headers.get('content-type') ?? '', /text\/html/i, `${app} page should be HTML`)
      const html = await page.text()
      assert.match(html, new RegExp(`<title>${title}</title>`), `${app} production document should retain its title`)

      const references = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"[^>]*>/gi)]
        .map((match) => match[1])
      assert.ok(references.some((reference) => reference.endsWith('.js')), `${app} should emit a JavaScript entry asset`)
      assert.ok(references.some((reference) => reference.endsWith('.css')), `${app} should emit a stylesheet`)
      assert.ok(references.some((reference) => reference.includes('icons/icon-192.png')), `${app} should emit its nested icon`)

      const stylesheets = []
      let manifest
      for (const reference of references) {
        const assetUrl = new URL(reference, appUrl)
        assert.ok(assetUrl.pathname.startsWith(basePath), `${app} asset ${reference} should stay beneath ${basePath}`)
        const asset = await fetch(assetUrl)
        assert.equal(asset.status, 200, `${app} asset ${assetUrl.pathname} returned ${asset.status}`)
        const contentType = asset.headers.get('content-type') ?? ''
        assert.doesNotMatch(contentType, /text\/html/i, `${app} asset ${assetUrl.pathname} should not fall back to HTML`)
        if (assetUrl.pathname.endsWith('.js')) assert.match(contentType, /javascript/i, `${app} entry asset should remain JavaScript`)
        if (assetUrl.pathname.endsWith('.css')) {
          assert.match(contentType, /text\/css/i, `${app} stylesheet should remain CSS`)
          stylesheets.push({ response: asset, url: assetUrl })
        }
        if (assetUrl.pathname.endsWith('.webmanifest')) manifest = await asset.json()
      }

      assert.ok(manifest, `${app} should expose its production web manifest`)
      const manifestUrl = new URL('manifest.webmanifest', appUrl)
      const startUrl = new URL(manifest.start_url, manifestUrl)
      assert.ok(startUrl.pathname.startsWith(basePath), `${app} manifest start URL should stay beneath ${basePath}`)
      const manifestStartPage = await fetch(startUrl)
      assert.equal(manifestStartPage.status, 200, `${app} manifest start URL returned ${manifestStartPage.status}`)
      assert.match(manifestStartPage.headers.get('content-type') ?? '', /text\/html/i, `${app} manifest start URL should return the app document`)
      assert.match(await manifestStartPage.text(), new RegExp(`<title>${title}</title>`), `${app} manifest start URL should load its app`)

      for (const reference of manifest.icons.map((icon) => icon.src)) {
        const assetUrl = new URL(reference, manifestUrl)
        assert.ok(assetUrl.pathname.startsWith(basePath), `${app} manifest resource ${reference} should stay beneath ${basePath}`)
        const asset = await fetch(assetUrl)
        assert.equal(asset.status, 200, `${app} manifest resource ${assetUrl.pathname} returned ${asset.status}`)
        assert.doesNotMatch(asset.headers.get('content-type') ?? '', /text\/html/i, `${app} manifest resource ${assetUrl.pathname} should not fall back to HTML`)
      }

      const serviceWorkerUrl = new URL('sw.js', appUrl)
      assert.ok(serviceWorkerUrl.pathname.startsWith(basePath), `${app} service worker should stay beneath ${basePath}`)
      const serviceWorker = await fetch(serviceWorkerUrl)
      assert.equal(serviceWorker.status, 200, `${app} service worker returned ${serviceWorker.status}`)
      assert.match(serviceWorker.headers.get('content-type') ?? '', /javascript/i, `${app} service worker should remain JavaScript`)

      for (const { response, url } of stylesheets) {
        const css = await response.text()
        const nestedAssets = [...css.matchAll(/url\((?:"|')?([^)"']+)(?:"|')?\)/g)]
          .map((match) => match[1])
          .filter((reference) => !/^(?:data:|https?:)/i.test(reference))
        assert.ok(nestedAssets.length > 0, `${app} stylesheet should include nested assets`)
        for (const reference of nestedAssets) {
          const assetUrl = new URL(reference, url)
          assert.ok(assetUrl.pathname.startsWith(basePath), `${app} nested asset ${reference} should stay beneath ${basePath}`)
          const asset = await fetch(assetUrl)
          assert.equal(asset.status, 200, `${app} nested asset ${assetUrl.pathname} returned ${asset.status}`)
          assert.doesNotMatch(asset.headers.get('content-type') ?? '', /text\/html/i, `${app} nested asset ${assetUrl.pathname} should not fall back to HTML`)
        }
      }

      const refreshedPage = await fetch(new URL(`${basePath}${deepRoute}`, origin))
      assert.equal(refreshedPage.status, 200, `${app} direct route refresh returned ${refreshedPage.status}`)
      assert.match(refreshedPage.headers.get('content-type') ?? '', /text\/html/i, `${app} direct route refresh should return HTML`)
      assert.match(await refreshedPage.text(), new RegExp(`<title>${title}</title>`), `${app} direct route refresh should return its app document`)
    }
  } finally {
    await Promise.all(servers.map((server) => server.close()))
  }
})

test('Platform and Workspace service worker releases replace app caches after activation', async () => {
  for (const [app, workerPath, basePath, expectedCache, previousCache] of [
    ['Platform', 'apps/platform/public/sw.js', '/platform/', 'spine-platform-v2', 'spine-flow-v1'],
    ['Workspace', 'packages/workbench-ui/public/sw.js', '/workspace/', 'spine-workbench-v2', 'spine-workbench-v1'],
  ]) {
    const source = read(workerPath)
    const cachePrefix = source.match(/const CACHE_PREFIX = '([^']+)'/)?.[1]
    const cacheVersion = source.match(/const CACHE = `\$\{CACHE_PREFIX\}(v\d+)`/)?.[1]
    assert.ok(cachePrefix && cacheVersion, `${app} should declare a prefixed release cache`)
    const cacheName = `${cachePrefix}${cacheVersion}`
    assert.equal(cacheName, expectedCache, `${app} should use a new release cache namespace`)
    assert.match(cacheName, /-v\d+$/, `${app} cache names should make release changes explicit`)

    const baseUrl = `https://installed.example.test${basePath}`
    const cachesByName = new Map()
    const previousWorker = createServiceWorkerRuntime(
      source.replace(/const CACHE = .+/, `const CACHE = '${previousCache}'`),
      { baseUrl, version: 'release one', cachesByName },
    )
    await previousWorker.dispatch('install')
    const oldEntries = cachesByName.get(previousCache)
    const oldNestedUrl = new URL('assets/app-v1.js', baseUrl).href
    oldEntries.set(oldNestedUrl, new Response('release one nested asset'))

    const updatedWorker = createServiceWorkerRuntime(source, {
      baseUrl,
      version: 'release two',
      cachesByName,
    })
    await updatedWorker.dispatch('install')
    assert.ok(cachesByName.has(previousCache), `${app} must preserve the active cache during install`)
    assert.ok(cachesByName.get(previousCache).has(oldNestedUrl), `${app} must retain prior nested assets during install`)
    assert.equal(
      await (await cachesByName.get(previousCache).get(new URL('index.html', baseUrl).href).clone()).text(),
      'release one app shell: ' + new URL('index.html', baseUrl).pathname,
      `${app} should not overwrite the old app shell during install`,
    )
    assert.equal(
      await (await cachesByName.get(cacheName).get(new URL('index.html', baseUrl).href).clone()).text(),
      'release two app shell: ' + new URL('index.html', baseUrl).pathname,
      `${app} should install the new app shell in its release cache`,
    )

    await updatedWorker.dispatch('activate')
    assert.ok(!cachesByName.has(previousCache), `${app} should remove the prior cache after activation`)
    assert.ok(![...cachesByName.values()].some(entries => entries.has(oldNestedUrl)), `${app} should remove stale nested assets`)

    const newNestedUrl = new URL('assets/app-v2.js', baseUrl).href
    const onlineRequest = { method: 'GET', mode: 'no-cors', url: newNestedUrl }
    const onlineResponse = await updatedWorker.dispatch('fetch', onlineRequest)
    assert.equal(await onlineResponse.text(), `release two nested asset: ${new URL(newNestedUrl).pathname}`)
    await new Promise(resolve => setImmediate(resolve))

    const offlineWorker = createServiceWorkerRuntime(source, {
      baseUrl,
      version: 'release two',
      cachesByName,
      offline: true,
    })
    const offlineResponse = await offlineWorker.dispatch('fetch', onlineRequest)
    assert.equal(await offlineResponse.text(), `release two nested asset: ${new URL(newNestedUrl).pathname}`)
  }
})

const configuredPreviewOrigin = process.env.SPINE_PREVIEW_ORIGIN?.trim().replace(/\/+$/, '')
const previewOrigin = configuredPreviewOrigin || 'http://127.0.0.1:3000'
async function openViteWebSocket(socketUrl, protocol, description) {
  const socket = new WebSocket(socketUrl, protocol)
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.close()
      reject(new Error(`${description} WebSocket handshake timed out`))
    }, 5_000)
    const cleanup = () => {
      clearTimeout(timeout)
      socket.removeEventListener('open', onOpen)
      socket.removeEventListener('error', onError)
      socket.removeEventListener('close', onClose)
    }
    const onOpen = () => {
      cleanup()
      try {
        assert.equal(socket.protocol, protocol, `${description} should complete the ${protocol} protocol handshake`)
        resolve()
      } catch (error) {
        socket.close()
        reject(error)
      }
    }
    const onError = () => {
      cleanup()
      reject(new Error(`${description} WebSocket handshake failed`))
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`${description} WebSocket closed before connecting`))
    }
    socket.addEventListener('open', onOpen, { once: true })
    socket.addEventListener('error', onError, { once: true })
    socket.addEventListener('close', onClose, { once: true })
  })
  return socket
}

async function openViteHmrSocket(basePath, get) {
  const client = await get(`${basePath}@vite/client`)
  const source = await client.text()
  const tokenMatch = source.match(/\bconst wsToken = ("(?:\\.|[^"])*")/)
  assert.ok(tokenMatch, `${basePath} should expose the Vite HMR handshake token`)
  const socketUrl = new URL(basePath, previewOrigin)
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  socketUrl.searchParams.set('token', JSON.parse(tokenMatch[1]))
  return openViteWebSocket(socketUrl, 'vite-hmr', `${basePath} Vite HMR`)
}

function waitForViteCssUpdate(socket, basePath) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      reject(new Error(`${basePath} did not deliver a Vite CSS hot-update message`))
    }, 8_000)
    const onMessage = event => {
      let payload
      try {
        payload = JSON.parse(event.data)
      } catch {
        return
      }
      if (payload.type !== 'update') return
      const changedModule = payload.updates?.find(item => item.path?.includes('index.css'))
      if (!changedModule) return
      clearTimeout(timeout)
      socket.removeEventListener('message', onMessage)
      resolve(changedModule)
    }
    socket.addEventListener('message', onMessage)
  })
}

async function assertViteHotUpdateIsolation(get) {
  const apps = [
    { name: 'Platform', basePath: '/__preview/platform/', cssPath: 'apps/platform/src/index.css' },
    { name: 'Workspace', basePath: '/__preview/workspace/', cssPath: 'packages/workbench-ui/src/index.css' },
  ]
  const originalSources = new Map(apps.map(app => {
    const sourceFile = join(root, app.cssPath)
    return [sourceFile, readFileSync(sourceFile, 'utf8')]
  }))
  const sockets = []
  const modifiedSources = new Set()

  try {
    for (const app of apps) {
      sockets.push(await openViteHmrSocket(app.basePath, get))
    }

    for (let index = 0; index < apps.length; index += 1) {
      const app = apps[index]
      const otherApp = apps[1 - index]
      const sourceFile = join(root, app.cssPath)
      const originalSource = originalSources.get(sourceFile)
      let crossAppUpdate = null
      const observeOtherSocket = event => {
        let payload
        try {
          payload = JSON.parse(event.data)
        } catch {
          return
        }
        if (payload.type !== 'update') return
        crossAppUpdate ??= payload.updates?.find(item => item.path?.includes('index.css')) ?? null
      }
      sockets[1 - index].addEventListener('message', observeOtherSocket)

      try {
        const update = waitForViteCssUpdate(sockets[index], app.basePath)
        modifiedSources.add(sourceFile)
        writeFileSync(sourceFile, `${originalSource}\n/* replit-hmr-probe:${process.pid}:${Date.now()} */\n`)
        const changedModule = await update
        assert.ok(['css-update', 'js-update'].includes(changedModule.type), `${app.name} should report a Vite module update`)
        assert.ok(changedModule.path.includes('index.css'), `${app.name} should identify the changed CSS module`)

        // Keep both channels open briefly after the expected update so a
        // simultaneous cross-app notification cannot pass unnoticed.
        await new Promise(resolve => setTimeout(resolve, 1_000))
        assert.equal(
          crossAppUpdate,
          null,
          `${app.name} CSS edit must not send a hot update to ${otherApp.name}`,
        )
      } finally {
        sockets[1 - index].removeEventListener('message', observeOtherSocket)
      }
    }
  } finally {
    for (const sourceFile of modifiedSources) {
      writeFileSync(sourceFile, originalSources.get(sourceFile))
    }
    for (const socket of sockets) socket.close()
  }
}

async function assertViteWebSocketReconnect(basePath, get) {
  const client = await get(`${basePath}@vite/client`)
  const source = await client.text()
  assert.match(source, /\[vite\] connecting/, `${basePath} should serve the Vite HMR client`)
  const tokenMatch = source.match(/\bconst wsToken = ("(?:\\.|[^"])*")/)
  assert.ok(tokenMatch, `${basePath} should expose the Vite HMR handshake token`)
  const token = JSON.parse(tokenMatch[1])
  const socketUrl = new URL(basePath, previewOrigin)
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  socketUrl.searchParams.set('token', token)

  const initialSocket = await openViteWebSocket(socketUrl, 'vite-hmr', `${basePath} initial Vite HMR`)
  const interrupted = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${basePath} interrupted Vite HMR socket did not close`)), 5_000)
    initialSocket.addEventListener('close', event => {
      clearTimeout(timeout)
      resolve(event)
    }, { once: true })
  })
  initialSocket.close()
  await interrupted

  // Vite's client probes this protocol after a disconnect, then reloads the page
  // once the server is reachable again.
  const pingUrl = new URL(socketUrl)
  pingUrl.search = ''
  const pingSocket = await openViteWebSocket(pingUrl, 'vite-ping', `${basePath} Vite restart probe`)
  pingSocket.close()

  await get(basePath)
  const reloadedClient = await get(`${basePath}@vite/client`)
  const reloadedSource = await reloadedClient.text()
  const reloadedTokenMatch = reloadedSource.match(/\bconst wsToken = ("(?:\\.|[^"])*")/)
  assert.ok(reloadedTokenMatch, `${basePath} should expose a Vite HMR token after reload`)
  const reloadedSocketUrl = new URL(basePath, previewOrigin)
  reloadedSocketUrl.protocol = reloadedSocketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  reloadedSocketUrl.searchParams.set('token', JSON.parse(reloadedTokenMatch[1]))
  const reconnectedSocket = await openViteWebSocket(reloadedSocketUrl, 'vite-hmr', `${basePath} reconnected Vite HMR`)
  reconnectedSocket.close()
}

async function assertViteHmrHandshake(basePath, get, previousToken) {
  const client = await get(`${basePath}@vite/client`)
  const source = await client.text()
  const tokenMatch = source.match(/\bconst wsToken = ("(?:\\.|[^"])*")/)
  assert.ok(tokenMatch, `${basePath} should expose a Vite HMR handshake token after restart`)
  const token = JSON.parse(tokenMatch[1])
  if (previousToken !== undefined) {
    assert.notEqual(token, previousToken, `${basePath} should issue a new Vite HMR token after restart`)
  }

  const socketUrl = new URL(basePath, previewOrigin)
  socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
  socketUrl.searchParams.set('token', token)
  const socket = await openViteWebSocket(socketUrl, 'vite-hmr', `${basePath} post-restart Vite HMR`)
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`${basePath} Vite HMR server did not confirm its post-restart connection`)), 5_000)
      socket.addEventListener('message', event => {
        let payload
        try {
          payload = JSON.parse(event.data)
        } catch {
          return
        }
        if (payload.type !== 'connected') return
        clearTimeout(timeout)
        resolve()
      })
    })
  } finally {
    socket.close()
  }
}

test('single-origin preview proxies preserve both app pages, isolate hot updates, and recover HMR', { timeout: 35_000 }, async (t) => {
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
    const css = await get(`${basePath}src/index.css`)
    assert.match(css.headers.get('content-type') ?? '', /javascript/i, `${app} stylesheet should be served as Vite's transformed CSS module`)
    await assertViteWebSocketReconnect(basePath, get)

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

  await assertViteHotUpdateIsolation(get)

  const health = await get('/__preview/platform/api/health')
  assert.match(health.headers.get('content-type') ?? '', /application\/json/i)
  assert.equal((await health.json()).service, 'platform')
})

test('both preview prefixes recover with fresh HMR handshakes after a full server restart', { timeout: 60_000 }, async (t) => {
  const previousTokens = process.env.SPINE_PRE_RESTART_HMR_TOKENS
    ? JSON.parse(process.env.SPINE_PRE_RESTART_HMR_TOKENS)
    : {}
  const apps = [
    ['Platform', '/__preview/platform/', 'Spine Intelligence Platform'],
    ['Workspace', '/__preview/workspace/', 'Spine Workspace'],
  ]
  const get = async (path) => {
    const response = await fetch(new URL(path, `${previewOrigin}/`))
    assert.equal(response.status, 200, `${path} returned ${response.status} after the server restart`)
    return response
  }

  // The workflow supervisor reports readiness when Marketing is listening.
  // Give the two proxied Vite servers time to finish starting as well.
  const deadline = Date.now() + 20_000
  let lastError
  while (Date.now() < deadline) {
    try {
      await Promise.all(apps.map(([, basePath]) => get(basePath)))
      lastError = undefined
      break
    } catch (error) {
      lastError = error
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
  if (lastError) {
    if (!configuredPreviewOrigin && lastError.cause?.code === 'ECONNREFUSED') {
      return t.skip('Restart the configured preview workflow or set SPINE_PREVIEW_ORIGIN to run post-restart checks')
    }
    throw lastError
  }

  for (const [app, basePath, title] of apps) {
    const page = await get(basePath)
    assert.match(page.headers.get('content-type') ?? '', /text\/html/i, `${app} should return its page after restart`)
    const html = await page.text()
    assert.match(html, new RegExp(`<title>${title}</title>`), `${app} should return the correct page after restart`)

    const stylesheet = await get(`${basePath}src/index.css?direct`)
    const stylesheetContentType = stylesheet.headers.get('content-type') ?? ''
    assert.match(stylesheetContentType, /text\/css/i, `${app} stylesheet should be served as CSS after restart`)
    assert.doesNotMatch(stylesheetContentType, /text\/html/i, `${app} stylesheet should not fall back to HTML after restart`)

    const iconHref = html.match(/<link\b[^>]*href="([^"]*icons\/icon-192\.png)"[^>]*>/)?.[1]
    assert.ok(iconHref, `${app} document should expose its nested icon after restart`)
    const iconUrl = new URL(iconHref, page.url)
    assert.ok(iconUrl.pathname.startsWith(`${basePath}icons/`), `${app} nested icon should resolve beneath its preview prefix`)
    const icon = await get(iconUrl.pathname)
    const iconContentType = icon.headers.get('content-type') ?? ''
    assert.match(iconContentType, /image\/png/i, `${app} nested icon should be served as PNG after restart`)
    assert.doesNotMatch(iconContentType, /text\/html/i, `${app} nested icon should not fall back to HTML after restart`)
    assert.deepEqual([...new Uint8Array(await icon.arrayBuffer()).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])

    await assertViteHmrHandshake(basePath, get, previousTokens[basePath])
  }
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

test('Replit deployment check validates destinations embedded in the Marketing build', async t => {
  const destinations = {
    VITE_PLATFORM_APP_URL: 'https://apps.release.example.test/platform?mode=release#workspace',
    VITE_WORKSPACE_APP_URL: 'https://apps.release.example.test/workspace?from=marketing#overview',
  }
  const previousEnv = Object.fromEntries(Object.keys(destinations).map(key => [key, process.env[key]]))
  const directory = mkdtempSync(join(tmpdir(), 'spine-marketing-build-'))
  const envDir = join(directory, 'env')
  const marketingDistPath = join(directory, 'dist')
  const rootPath = join(root)
  t.after(() => {
    rmSync(directory, { recursive: true, force: true })
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  for (const [key, value] of Object.entries(destinations)) process.env[key] = value
  await build({
    configFile: false,
    root: join(root, 'apps/marketing'),
    envDir,
    plugins: [reactPlugin()],
    resolve: { alias: { '@': join(root, 'apps/marketing/src') } },
    publicDir: false,
    logLevel: 'silent',
    build: { outDir: marketingDistPath, emptyOutDir: true },
  })

  const evidence = checkReplitDeployment({ rootPath, env: destinations, marketingDistPath })
  assert.equal(evidence.state, 'configuration_validated')
  assert.equal(evidence.externalPorts, 1)
  assert.equal(evidence.deploymentComplete, false)
  assert.equal(evidence.reconciled, false)

  const additionalAsset = join(marketingDistPath, 'additional-links.svg')
  for (const credentialedUrl of [
    'https://user:password@hidden.example.test/path',
    'https://user@hidden.example.test/path',
    'https://:password@hidden.example.test/path',
  ]) {
    writeFileSync(additionalAsset, `<svg><a href=${JSON.stringify(credentialedUrl)} /></svg>\n`)
    assert.throws(
      () => checkReplitDeployment({ rootPath, env: destinations, marketingDistPath }),
      /Marketing production assets must not contain HTTPS URLs with credentials/,
    )
  }
  writeFileSync(additionalAsset, '<svg><a href="https://docs.example.test/guide" /></svg>\n')
  assert.doesNotThrow(() => checkReplitDeployment({ rootPath, env: destinations, marketingDistPath }))

  assert.throws(
    () => checkReplitDeployment({
      rootPath,
      env: { ...destinations, VITE_WORKSPACE_APP_URL: 'https://workspace.other-release.example.test/' },
      marketingDistPath,
    }),
    /Marketing production assets do not contain the release destination for VITE_WORKSPACE_APP_URL/,
  )

  for (const [key, value] of [
    ['VITE_PLATFORM_APP_URL', 'https://user:password@platform.release.example.test/'],
    ['VITE_WORKSPACE_APP_URL', 'https://user@workspace.release.example.test/'],
  ]) {
    assert.throws(
      () => checkReplitDeployment({
        rootPath,
        env: { ...destinations, [key]: value },
        marketingDistPath,
      }),
      new RegExp(`Production app destination must not include URL credentials: ${key}`),
    )
  }

  assert.throws(
    () => checkReplitDeployment({
      rootPath,
      env: {
        ...destinations,
        VITE_WORKSPACE_APP_URL: destinations.VITE_PLATFORM_APP_URL,
      },
      marketingDistPath,
    }),
    /Platform and Workspace production destinations must be different URLs.*VITE_PLATFORM_APP_URL and VITE_WORKSPACE_APP_URL resolve to the same destination/,
  )

  assert.throws(
    () => checkReplitDeployment({
      rootPath,
      env: {
        VITE_PLATFORM_APP_URL: 'https://apps.release.example.test',
        VITE_WORKSPACE_APP_URL: 'https://apps.release.example.test/',
      },
      marketingDistPath,
    }),
    /resolve to the same destination/,
  )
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
