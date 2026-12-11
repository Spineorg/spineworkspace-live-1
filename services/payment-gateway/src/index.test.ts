import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'

let server: Server
let baseUrl: string
let observed: { url?: string; authorization?: string; idempotency?: string; signature?: string; razorpaySignature?: string; eventId?: string; body: string }
const originalNodeEnv = process.env.NODE_ENV

beforeEach(async () => {
  delete process.env.PLATFORM_BILLING_URL
  observed = { body: '' }
  server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      observed = { url: request.url, authorization: request.headers.authorization, idempotency: request.headers['idempotency-key'] as string | undefined, signature: request.headers['stripe-signature'] as string | undefined, razorpaySignature: request.headers['x-razorpay-signature'] as string | undefined, eventId: request.headers['x-razorpay-event-id'] as string | undefined, body }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ state: request.url?.includes('webhooks') ? 'processed' : 'redirect_required', url: 'https://provider.example.test/session' }))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Upstream test server did not bind')
  baseUrl = `http://127.0.0.1:${address.port}`
})
afterEach(async () => {
  server.close()
  await once(server, 'close')
  delete process.env.PLATFORM_BILLING_URL
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
})

describe('payment gateway proxy', () => {
  it('requires an authoritative Platform upstream', async () => {
    const { default: app } = await import('./index')
    const response = await app.request('/api/v1/billing/status')
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ state: 'configuration_required', entitlementChanged: false })
  })

  it('rejects invalid upstreams, embedded credentials, and production HTTP', async () => {
    const { default: app } = await import('./index')
    for (const url of ['not-a-url', 'ftp://billing.example.test', 'https://user:password@billing.example.test']) {
      process.env.PLATFORM_BILLING_URL = url
      const response = await app.request('/api/v1/billing/status')
      expect(response.status).toBe(503)
      expect(await response.json()).toMatchObject({ state: 'configuration_invalid', entitlementChanged: false })
    }
    process.env.NODE_ENV = 'production'
    process.env.PLATFORM_BILLING_URL = baseUrl
    const response = await app.request('/api/v1/billing/status')
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ state: 'configuration_invalid', entitlementChanged: false })
    expect(observed.body).toBe('')
  })

  it('forwards identity and idempotency without creating local payment state', async () => {
    process.env.PLATFORM_BILLING_URL = baseUrl
    const { default: app } = await import('./index')
    const response = await app.request('/api/v1/billing/checkout', { method: 'POST', headers: { authorization: 'Bearer fixture', 'idempotency-key': 'idem_fixture_12345', 'content-type': 'application/json' }, body: JSON.stringify({ planKey: 'team_monthly' }) })
    expect(response.status).toBe(200)
    expect(observed).toMatchObject({ url: '/api/billing/checkout', authorization: 'Bearer fixture', idempotency: 'idem_fixture_12345', body: '{"planKey":"team_monthly"}' })
  })

  it('preserves the raw webhook payload and Stripe signature', async () => {
    process.env.PLATFORM_BILLING_URL = baseUrl
    const { default: app } = await import('./index')
    const payload = '{"id":"evt_fixture","data":{"object":{"id":"sub_fixture"}}}'
    const response = await app.request('/api/v1/billing/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=fixture', 'content-type': 'application/json' }, body: payload })
    expect(response.status).toBe(200)
    expect(observed).toMatchObject({ url: '/api/billing/webhooks/stripe', signature: 't=1,v1=fixture', body: payload })
  })

  it('preserves Razorpay event identity, signature, and raw payload', async () => {
    process.env.PLATFORM_BILLING_URL = baseUrl
    const { default: app } = await import('./index')
    const payload = '{"event":"subscription.activated","payload":{"subscription":{"entity":{"id":"sub_fixture"}}}}'
    const response = await app.request('/api/v1/billing/webhooks/razorpay', { method: 'POST', headers: { 'x-razorpay-signature': 'fixture-sha256', 'x-razorpay-event-id': 'evt_razorpay_fixture', 'content-type': 'application/json' }, body: payload })
    expect(response.status).toBe(200)
    expect(observed).toMatchObject({ url: '/api/billing/webhooks/razorpay', razorpaySignature: 'fixture-sha256', eventId: 'evt_razorpay_fixture', body: payload })
  })

  it('rejects oversized webhooks before allocating or forwarding the upstream body', async () => {
    process.env.PLATFORM_BILLING_URL = baseUrl
    const { default: app } = await import('./index')
    const response = await app.request('/api/v1/billing/webhooks/razorpay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(257 * 1024) })
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ state: 'payload_too_large', entitlementChanged: false })
    expect(observed.body).toBe('')
  })
})
