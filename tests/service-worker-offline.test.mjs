import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'

const origin = 'https://spine.example'

function createCacheStorage() {
  const cachesByName = new Map()

  function createCache(name) {
    const entries = new Map()
    return {
      async addAll(urls) {
        for (const url of urls) {
          const shell = url.endsWith('/index.html')
            ? name.startsWith('spine-platform-') ? '<html>Platform shell</html>' : '<html>Workspace shell</html>'
            : `cached:${url}`
          entries.set(new URL(url).href, new Response(shell))
        }
      },
      async match(request) {
        const key = request instanceof Request ? request.url : new URL(request, origin).href
        const response = entries.get(key)
        return response?.clone()
      },
      async put(request, response) {
        entries.set(request.url, response)
      },
    }
  }

  return {
    async open(name) {
      if (!cachesByName.has(name)) cachesByName.set(name, createCache(name))
      return cachesByName.get(name)
    },
    async keys() {
      return [...cachesByName.keys()]
    },
    async delete(name) {
      return cachesByName.delete(name)
    },
    async match(request) {
      for (const cache of cachesByName.values()) {
        const response = await cache.match(request)
        if (response) return response
      }
      return undefined
    },
    names() {
      return [...cachesByName.keys()]
    },
  }
}

async function startWorker({ file, scope, caches }) {
  const listeners = new Map()
  const self = {
    location: new URL('sw.js', scope),
    registration: { scope },
    clients: { claim: async () => {} },
    addEventListener(type, callback) {
      listeners.set(type, callback)
    },
    skipWaiting: async () => {},
  }
  const source = await readFile(new URL(file, `file://${process.cwd()}/`), 'utf8')
  vm.runInNewContext(source, { self, caches, URL, fetch: async () => { throw new TypeError('offline') } })

  return {
    async dispatchLifecycle(type) {
      let pending
      listeners.get(type)({ waitUntil(promise) { pending = promise } })
      await pending
    },
    async navigate(path) {
      const request = { method: 'GET', mode: 'navigate', url: new URL(path, scope).href }
      let responsePromise
      listeners.get('fetch')({ request, respondWith(promise) { responsePromise = promise } })
      return responsePromise
    },
    async handleForeignRoute(path) {
      const request = { method: 'GET', mode: 'navigate', url: new URL(path, origin).href }
      let intercepted = false
      listeners.get('fetch')({ request, respondWith() { intercepted = true } })
      return intercepted
    },
  }
}

test('installed Platform and Workspace workers serve their own deep routes offline', async () => {
  const caches = createCacheStorage()
  const platform = await startWorker({
    file: 'apps/platform/public/sw.js',
    scope: `${origin}/__preview/platform/`,
    caches,
  })
  const workspace = await startWorker({
    file: 'packages/workbench-ui/public/sw.js',
    scope: `${origin}/__preview/workspace/`,
    caches,
  })

  await platform.dispatchLifecycle('install')
  await workspace.dispatchLifecycle('install')
  await platform.dispatchLifecycle('activate')
  await workspace.dispatchLifecycle('activate')

  assert.deepEqual(caches.names().sort(), ['spine-platform-v2', 'spine-workbench-v2'])

  const platformResponse = await platform.navigate('organization/settings/integrations')
  const workspaceResponse = await workspace.navigate('account/success/renewals')
  assert.match(await platformResponse.text(), /Platform shell/)
  assert.match(await workspaceResponse.text(), /Workspace shell/)

  assert.equal(await platform.handleForeignRoute('/__preview/workspace/account/success/renewals'), false)
  assert.equal(await workspace.handleForeignRoute('/__preview/platform/organization/settings/integrations'), false)
})
