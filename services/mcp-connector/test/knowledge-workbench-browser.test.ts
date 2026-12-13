import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Server } from 'node:http'
import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { build } from 'esbuild'
import { createKnowledgeReadRoutes } from '../../../apps/platform/api/routes/knowledge-read'
import type { KnowledgeRecord } from '../../knowledge/src/sync/contracts'
import { openHeadlessFixture } from './helpers/headless-browser'

const chromium = process.env.CHROMIUM_PATH || '/usr/bin/chromium'
const chromiumAvailable = await access(chromium, constants.X_OK).then(() => true, () => false)

test('headless Workbench refresh renders the new revision and removes stale records on denial', { skip: chromiumAvailable ? false : 'Existing Chromium binary unavailable; browser render proof not run', timeout: 45_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'knowledge-browser-fixture-'))
  let browser: Awaited<ReturnType<typeof openHeadlessFixture>> | undefined
  let server: Server | undefined
  t.after(async () => {
    await browser?.close()
    if (server) await new Promise<void>((resolve, reject) => { server!.close(error => error ? reject(error) : resolve()); server!.closeAllConnections() })
    await rm(directory, { recursive: true, force: true })
  })
  const authority = { tenantId: 'tenant-browser-fixture', workspaceId: 'workspace-browser-fixture', userId: 'reader-browser-fixture', role: 'member' }
  let active = true
  let reads = 0
  let current: KnowledgeRecord = {
    schemaVersion: 1, tenantId: authority.tenantId, workspaceId: authority.workspaceId, sourceId: 'browser-fixture', id: 'refresh-fixture',
    revision: 1, category: 'knowledge', approval: 'approved', title: 'Knowledge refresh fixture', text: 'Fixture revision one.',
    access: { scope: 'personal', ownerActorId: authority.userId, allowedActorIds: [] },
    provenance: { sourceUrl: 'https://fixtures.invalid', sourceRevision: 'one', link: 'https://fixtures.invalid/document' }, updatedAt: '2026-12-13T00:00:00.000Z',
  }
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const bundle = await build({
    absWorkingDir: root, nodePaths: [join(root, 'apps/platform/node_modules')], bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.env': JSON.stringify({ DEV: false, VITE_CLERK_PUBLISHABLE_KEY: '' }), 'process.env.NODE_ENV': JSON.stringify('test') },
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { KnowledgePanel } from './apps/platform/src/workbench/KnowledgePanel';
      import { createKnowledgeClient } from './apps/platform/src/workbench/knowledge-client';
      const client = createKnowledgeClient({ getSessionToken: async () => 'isolated-browser-fixture' });
      createRoot(document.getElementById('root')).render(<KnowledgePanel client={client} />);
    ` },
  })
  const app = new Hono()
  app.get('/fixture', c => c.html('<!doctype html><html><body><main id="root"></main><script type="module" src="/fixture.js"></script></body></html>'))
  app.get('/fixture.js', c => c.body(bundle.outputFiles[0].text, 200, { 'content-type': 'text/javascript' }))
  app.route('/', createKnowledgeReadRoutes({
    resolveAuthority: async request => {
      reads++
      if (request.headers.get('authorization') !== 'Bearer isolated-browser-fixture') return { ok: false, status: 401, code: 'one_auth_required' }
      return active ? { ok: true, authority } : { ok: false, status: 403, code: 'knowledge_membership_denied' }
    },
    store: { listLatest: async () => [structuredClone(current)] },
  }))
  server = createAdaptorServer({ fetch: app.fetch, overrideGlobalObjects: false }) as Server
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('browser_fixture_server_unavailable')
  browser = await openHeadlessFixture(chromium, join(directory, 'chromium-profile'), `http://127.0.0.1:${address.port}/fixture`)
  await browser.waitFor(`document.querySelector('.wb-knowledge-records')?.textContent.includes('Fixture revision one.')`)
  assert.equal(await browser.evaluate(`document.querySelector('.wb-memory-meta').textContent.includes('Synthetic fixture')`), true)

  current = { ...current, revision: 2, text: `Fixture revision two. ${'Approved source context. '.repeat(250)}`, provenance: { ...current.provenance, sourceRevision: 'two' } }
  const refresh = `Array.from(document.querySelectorAll('button')).find(button => button.textContent.includes('Refresh knowledge')).click()`
  await browser.evaluate(refresh)
  await browser.waitFor(`document.querySelector('.wb-knowledge-records')?.textContent.includes('Fixture revision two.')`)
  assert.equal(await browser.evaluate(`document.querySelector('.wb-knowledge-records').textContent.includes('Fixture revision one.')`), false)
  assert.equal(await browser.evaluate(`document.querySelector('.wb-knowledge-records').textContent.includes('Excerpt; open source for full document.')`), true)

  active = false
  await browser.evaluate(refresh)
  await browser.waitFor(`document.querySelector('[role="alert"]')?.textContent.includes('Knowledge access denied')`)
  assert.equal(await browser.evaluate(`document.querySelectorAll('.wb-knowledge-records article').length`), 0)
  assert.equal(await browser.evaluate(`document.body.textContent.includes('Fixture revision two.')`), false)
  assert(reads >= 3)
  t.diagnostic('Headless Chromium rendered the actual KnowledgePanel using the first-party HTTP client; refresh, excerpt indicator and denial clearing verified. Token and membership were synthetic fixtures; Clerk login remains unverified.')
})
