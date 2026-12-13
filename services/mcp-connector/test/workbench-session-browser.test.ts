import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from 'node:http'
import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { buildWorkbenchFixtureBundle, workbenchFixtureHtml } from './helpers/workbench-execution-browser'
import { openHeadlessFixture } from './helpers/headless-browser'

const chromium = process.env.CHROMIUM_PATH || '/usr/bin/chromium'
const chromiumAvailable = await access(chromium, constants.X_OK).then(() => true, () => false)

test('embedded Workbench shares the Platform session bridge and discards late or denied scope data', { skip: chromiumAvailable ? false : 'Chromium unavailable; session browser proof not run', timeout: 45_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-session-browser-'))
  let browser: Awaited<ReturnType<typeof openHeadlessFixture>> | undefined
  let server: Server | undefined
  let releaseProjection: (() => void) | undefined
  t.after(async () => {
    releaseProjection?.()
    await browser?.close()
    if (server) await new Promise<void>((resolve, reject) => { server!.close(error => error ? reject(error) : resolve()); server!.closeAllConnections() })
    await rm(directory, { recursive: true, force: true })
  })
  let session: { token: string | null; sessionId: string | null; userId: string | null; orgId: string | null } = { token: 'client-fixture-token', sessionId: 'session-one', userId: 'reader-one', orgId: 'org-one' }
  let holdProjection = false
  let projectionBlocked = false
  let authorizedMemoryReads = 0
  let authorizedKnowledgeReads = 0
  const projection = {
    profile: { tenantId: 'tenant-browser', workspaceId: 'workspace-browser', organization: 'Isolated private organization', role: 'Team Member', businessModel: 'product', objectives: [] },
    revision: 7, updatedAt: '2026-12-13T00:00:00.000Z', evidence: 'development_sample',
    workbench: { domains: ['account-success'], views: [], kpis: [] }, sourceSummary: { total: 0, proposed: 0, readbackMatched: 0, pendingReadback: 0 }, connectors: [], recentEvents: [],
  }
  const bundle = await buildWorkbenchFixtureBundle()
  const app = new Hono()
  app.get('/fixture/workbench', c => c.html(workbenchFixtureHtml))
  app.get('/fixture/workbench.js', c => c.body(bundle, 200, { 'content-type': 'text/javascript' }))
  app.get('/fixture/session', c => c.json(session))
  app.get('/api/organization-memory/projection', async c => {
    if (c.req.header('authorization') !== 'Bearer client-fixture-token') return c.json({ reason: 'membership_inactive' }, 403)
    authorizedMemoryReads++
    if (holdProjection) {
      projectionBlocked = true
      await new Promise<void>(resolve => { releaseProjection = resolve })
    }
    return c.json(projection)
  })
  app.post('/api/knowledge/read', async c => {
    if (c.req.header('authorization') !== 'Bearer client-fixture-token') return c.json({ error: 'knowledge_membership_denied' }, 403)
    authorizedKnowledgeReads++
    const { tool } = await c.req.json()
    return c.json({ version: 'spine-knowledge-read.v1', evidence: 'synthetic_fixture', tool, revision: `sha256:${'c'.repeat(64)}`, canonicalPromotion: 'not_permitted', count: 1,
      records: [{ id: 'private-record', sourceId: 'fixture', revision: 1, category: 'knowledge', title: 'Permitted fixture', text: 'Private scoped browser fixture', scope: 'org', provenance: { sourceUrl: 'https://fixture.invalid', sourceRevision: 'one', link: 'https://fixture.invalid/document' }, updatedAt: '2026-12-13T00:00:00Z', approval: 'approved', role: 'context_item' }] })
  })
  server = createAdaptorServer({ fetch: app.fetch, overrideGlobalObjects: false }) as Server
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fixture_server_unavailable')
  browser = await openHeadlessFixture(chromium, join(directory, 'profile'), `http://127.0.0.1:${address.port}/fixture/workbench`)
  await browser.waitFor(`document.querySelector('.wb-context')?.textContent.includes('Isolated private organization')`)
  await browser.waitFor(`document.querySelector('.wb-knowledge-records')?.textContent.includes('Private scoped browser fixture')`)
  assert(authorizedMemoryReads > 0 && authorizedKnowledgeReads > 0, 'both default clients must use the one Platform bearer bridge')
  await browser.evaluate('window.__seedWorkbenchFixtureCache()')
  assert.equal(await browser.evaluate('window.__workbenchFixtureCachePresent()'), true)

  holdProjection = true
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Refresh').click()`)
  const deadline = Date.now() + 5000
  while (!projectionBlocked && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
  assert(projectionBlocked)
  session = { token: 'denied-fixture-token', sessionId: 'session-two', userId: 'reader-two', orgId: 'org-two' }
  await browser.evaluate('window.__refreshWorkbenchFixtureSession()')
  await browser.waitFor(`document.querySelector('.wb-memory-error[role="alert"]') !== null`)
  releaseProjection?.(); holdProjection = false
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(await browser.evaluate(`document.body.textContent.includes('Isolated private organization') || document.body.textContent.includes('Private scoped browser fixture')`), false)
  assert.equal(await browser.evaluate(`document.querySelector('.wb-twin-actions') === null && document.querySelector('.wb-knowledge-records') === null`), true)
  assert.equal(await browser.evaluate('window.__workbenchFixtureCachePresent()'), false)

  session = { token: 'client-fixture-token', sessionId: 'session-three', userId: 'reader-one', orgId: 'org-one' }
  await browser.evaluate('window.__refreshWorkbenchFixtureSession()')
  await browser.waitFor(`document.querySelector('.wb-context')?.textContent.includes('Isolated private organization')`)
  await browser.evaluate('window.__seedWorkbenchFixtureCache()')
  session = { token: null, sessionId: null, userId: null, orgId: null }
  await browser.evaluate('window.__refreshWorkbenchFixtureSession()')
  await browser.waitFor(`document.querySelector('.wb-memory-error[role="alert"]') !== null`)
  assert.equal(await browser.evaluate(`document.body.textContent.includes('Isolated private organization') || document.body.textContent.includes('Private scoped browser fixture')`), false)
  assert.equal(await browser.evaluate('window.__workbenchFixtureCachePresent()'), false)
  t.diagnostic('Actual AuthProvider and embedded Workbench clients rendered in isolated Chromium. Clerk hook and HTTP data are synthetic fixtures; this proves shared bearer wiring and cache clearing, not external identity or membership authority.')
})
