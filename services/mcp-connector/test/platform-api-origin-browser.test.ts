import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import type { Server } from 'node:http'
import { Hono } from 'hono'
import { createAdaptorServer } from '@hono/node-server'
import { z } from 'zod'
import { createRouter, publicQuery } from '../../../apps/platform/api/middleware'
import { getEnvironmentConfiguration } from '../../../apps/platform/api/services/environment-configuration'
import { workbenchCors } from '../../../apps/platform/api/lib/workbench-cors'
import { buildWorkbenchFixtureBundle, workbenchFixtureHtml } from './helpers/workbench-execution-browser'
import { openHeadlessFixture } from './helpers/headless-browser'

const requirePlatform = createRequire(new URL('../../../apps/platform/package.json', import.meta.url))
const { fetchRequestHandler } = requirePlatform('@trpc/server/adapters/fetch')
const chromium = process.env.CHROMIUM_PATH || '/usr/bin/chromium'
const chromiumAvailable = await access(chromium, constants.X_OK).then(() => true, () => false)

test('configured separate API origin receives tRPC, readiness and administration bearer reads without cross-origin cookies', { skip: chromiumAvailable ? false : 'Chromium unavailable; cross-origin browser proof not run', timeout: 45_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'platform-api-origin-browser-'))
  let browser: Awaited<ReturnType<typeof openHeadlessFixture>> | undefined
  const servers: Server[] = []
  const originalOrigins = process.env.WORKBENCH_ORIGINS
  t.after(async () => {
    await browser?.close()
    for (const server of servers) await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections() })
    if (originalOrigins === undefined) delete process.env.WORKBENCH_ORIGINS
    else process.env.WORKBENCH_ORIGINS = originalOrigins
    await rm(directory, { recursive: true, force: true })
  })
  const serve = async (app: Hono) => {
    const server = createAdaptorServer({ fetch: app.fetch, overrideGlobalObjects: false }) as Server
    servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('fixture_server_unavailable')
    return `http://127.0.0.1:${address.port}`
  }
  const observed: { path: string; method: string; origin?: string; bearer?: string; cookie?: string }[] = []
  const responseHeaders: { path: string; status: number; allowedOrigin: string | null }[] = []
  const failedReplies: unknown[] = []
  const api = new Hono()
  api.use('/api/*', async (c, next) => {
    await next()
    responseHeaders.push({ path: c.req.path, status: c.res.status, allowedOrigin: c.res.headers.get('access-control-allow-origin') })
  })
  api.use('/api/*', workbenchCors)
  api.use('/api/*', async (c, next) => {
    if (c.req.method !== 'OPTIONS') observed.push({ path: c.req.path, method: c.req.method, origin: c.req.header('origin'), bearer: c.req.header('authorization'), cookie: c.req.header('cookie') })
    if (c.req.header('authorization') !== 'Bearer isolated-client-token') return c.json({ error: 'fixture_session_required' }, 401)
    await next()
  })
  const router = createRouter({ platform: createRouter({ environment: createRouter({ configuration: publicQuery.input(z.enum(['development', 'customer_zero', 'external'])).query(({ input }) => getEnvironmentConfiguration(input)) }) }) })
  api.all('/api/trpc/*', async c => {
    const response = await fetchRequestHandler({ endpoint: '/api/trpc', req: c.req.raw, router, createContext: async () => ({}) })
    if (!response.ok) failedReplies.push({ status: response.status, body: await response.clone().json() })
    return response
  })
  let ready = false
  api.get('/api/health/ready', c => c.json({ status: ready ? 'ready' : 'configuration_required', ready,
    evidence: ready ? 'isolated-origin-fixture' : 'isolated-binding-required', observedAt: '2026-12-13T00:00:00.000Z' }, ready ? 200 : 503))
  api.get('/api/marketplace-onboarding/listings', c => c.json({ reason: 'isolated-marketplace-unconfigured' }, 503))
  api.get('/api/billing/status', c => c.json({ reason: 'isolated-billing-unconfigured' }, 503))
  const apiOrigin = await serve(api)

  const frontend = new Hono()
  let frontendApiRequests = 0
  frontend.all('/api/*', c => { frontendApiRequests++; return c.json({ error: 'wrong_frontend_origin' }, 500) })
  frontend.get('/fixture/session', c => c.json({ token: 'isolated-client-token', sessionId: 'origin-session', userId: 'origin-user', orgId: 'origin-org' }))
  frontend.get('/fixture/workbench', c => { c.header('set-cookie', 'fixture_session_cookie=private-fixture; Path=/; SameSite=Lax'); return c.html(workbenchFixtureHtml) })
  const bundle = await buildWorkbenchFixtureBundle({ apiOrigin, surface: 'environment' })
  frontend.get('/fixture/workbench.js', c => c.body(bundle, 200, { 'content-type': 'text/javascript' }))
  const administrationBundle = await buildWorkbenchFixtureBundle({ apiOrigin, surface: 'administration' })
  frontend.get('/fixture/administration', () => {
    const html = workbenchFixtureHtml.replace('/fixture/workbench.js', '/fixture/administration.js')
    const bodyStart = html.indexOf('<body>')
    const encoder = new TextEncoder()
    // Reproduce the navigation race deterministically: response headers and
    // head arrive before body. The browser helper must await this document's
    // DOMContentLoaded rather than expose an unparsed document to assertions.
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(encoder.encode(html.slice(0, bodyStart)))
      setTimeout(() => { controller.enqueue(encoder.encode(html.slice(bodyStart))); controller.close() }, 100)
    } }), { headers: { 'content-type': 'text/html; charset=UTF-8' } })
  })
  frontend.get('/fixture/administration.js', c => c.body(administrationBundle, 200, { 'content-type': 'text/javascript' }))
  const frontendOrigin = await serve(frontend)
  process.env.WORKBENCH_ORIGINS = frontendOrigin
  browser = await openHeadlessFixture(chromium, join(directory, 'profile'), `${frontendOrigin}/fixture/workbench`)
  try {
    await browser.waitFor(`Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === 'Check readiness')`)
  } catch (error) {
    t.diagnostic(JSON.stringify({ observed: observed.map(row => ({ ...row, bearer: Boolean(row.bearer), cookie: Boolean(row.cookie) })), frontendApiRequests, failedReplies, responseHeaders,
      queryErrors: await browser.evaluate('window.__workbenchFixtureQueryErrors()'), dom: await browser.evaluate('document.body.textContent.slice(0, 2500)') }))
    throw error
  }
  assert.equal(await browser.evaluate(`document.cookie.includes('fixture_session_cookie=private-fixture')`), true)
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Check readiness').click()`)
  await browser.waitFor(`document.body.textContent.includes('isolated-binding-required') && document.body.textContent.includes('configuration_required')`)
  ready = true
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Check readiness').click()`)
  await browser.waitFor(`document.body.textContent.includes('isolated-origin-fixture')`)
  await browser.close()
  browser = await openHeadlessFixture(chromium, join(directory, 'profile'), `${frontendOrigin}/fixture/administration`)
  await browser.waitFor(`document.body.textContent.includes('isolated-billing-unconfigured') && document.body.textContent.includes('Marketplace registry is not configured')`)
  const trpc = observed.filter(row => row.path.startsWith('/api/trpc/') && row.bearer === 'Bearer isolated-client-token')
  const readiness = observed.filter(row => row.path === '/api/health/ready')
  const administration = observed.filter(row => ['/api/marketplace-onboarding/listings', '/api/billing/status'].includes(row.path) && row.bearer === 'Bearer isolated-client-token')
  assert(trpc.length > 0)
  assert.equal(readiness.length, 2)
  assert.equal(new Set(administration.map(row => row.path)).size, 2)
  for (const row of [...trpc, ...readiness, ...administration]) {
    assert.equal(row.origin, frontendOrigin)
    assert.equal(row.bearer, 'Bearer isolated-client-token')
    assert.equal(row.cookie, undefined, 'cross-origin API requests must not require ambient browser cookies')
  }
  assert(observed.every(row => row.method === 'GET'), 'transport proof must not request activation, publication, checkout or another mutation')
  assert.equal(frontendApiRequests, 0, 'tRPC and readiness must not silently target the frontend host')
  for (const response of responseHeaders.filter(row => row.status === 200)) assert.equal(response.allowedOrigin, frontendOrigin)
  const wrongOrigin = await fetch(`${apiOrigin}/api/trpc/platform.environment.configuration`, { method: 'OPTIONS', headers: { origin: 'https://not-authorized.invalid', 'access-control-request-method': 'GET' } })
  assert.equal(wrongOrigin.status, 403)
  t.diagnostic('Actual production tRPC provider, Environment, Marketplace and Billing pages ran across two isolated loopback origins with the shared CORS middleware. Only local fixture GETs were made. Bearer and data are client fixtures, not external identity, billing, provider or live deployment proof.')
})
