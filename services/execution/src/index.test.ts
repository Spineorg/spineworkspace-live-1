import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'

let server: Server
let baseUrl: string

beforeEach(async () => {
  delete process.env.PLATFORM_EXECUTION_URL
  server = createServer((request, response) => {
    if (request.url?.startsWith('/api/governed-execution/approvals/')) {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ state: 'reconciled', receipt: { planHash: 'sha256:test', stage: 'reconciled' } }))
      return
    }
    if (request.url?.startsWith('/api/governed-execution/receipts/')) {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ state: 'reconciled', receipt: { planHash: 'sha256:test', stage: 'reconciled' } }))
      return
    }
    response.writeHead(404).end()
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
  delete process.env.PLATFORM_EXECUTION_URL
})

describe('execution service governed proxy', () => {
  it('requires a real upstream instead of returning a sample reconciliation', async () => {
    const { default: app } = await import('./index')
    const response = await app.request('/api/v1/executions/sha256:test/approve', { method: 'POST', body: JSON.stringify({ reason: 'approved' }) })
    expect(response.status).toBe(503)
    expect((await response.json() as { state: string }).state).toBe('configuration_required')
  })

  it('forwards approval and independent readback to the governed Platform', async () => {
    process.env.PLATFORM_EXECUTION_URL = baseUrl
    const { default: app } = await import('./index')
    const approved = await app.request('/api/v1/executions/sha256:test/approve', { method: 'POST', body: JSON.stringify({ reason: 'approved' }) })
    expect(approved.status).toBe(200)
    expect((await approved.json() as { state: string }).state).toBe('reconciled')
    const readback = await app.request('/api/v1/executions/sha256:test/readback', { method: 'POST', body: '{}' })
    expect(readback.status).toBe(200)
    expect((await readback.json() as { state: string }).state).toBe('reconciled')
  })
})
