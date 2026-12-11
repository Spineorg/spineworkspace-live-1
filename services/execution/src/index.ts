import { createService, startService } from '../../shared/service'
import type { Context } from 'hono'

const app = createService({ name: 'execution', version: '2026-12-11.v1', owner: 'Governed Execution', contract: 'governed-execution.v1' })

async function upstream(c: Context, path: string, init?: RequestInit) {
  const base = process.env.PLATFORM_EXECUTION_URL?.replace(/\/$/, '')
  if (!base) return c.json({ state: 'configuration_required', reason: 'PLATFORM_EXECUTION_URL is required', reconciled: false }, 503)
  const headers = new Headers(init?.headers)
  headers.set('accept', 'application/json')
  if (c.req.header('authorization')) headers.set('authorization', c.req.header('authorization')!)
  if (c.req.header('x-correlation-id')) headers.set('x-correlation-id', c.req.header('x-correlation-id')!)
  return fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(10_000) })
}

app.post('/api/v1/executions/:planHash/approve', async c => {
  const planHash = c.req.param('planHash')
  const body = await c.req.json().catch(() => ({})) as { reason?: string; auditReason?: string }
  const auditReason = body.auditReason || body.reason
  if (!auditReason?.trim()) return c.json({ error: 'audit_reason_required', dispatched: false }, 400)
  return upstream(c, `/api/governed-execution/approvals/${encodeURIComponent(planHash)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ auditReason: auditReason.trim() }),
  })
})
app.post('/api/v1/executions/:planHash/readback', c => upstream(c, `/api/governed-execution/receipts/${encodeURIComponent(c.req.param('planHash'))}/readback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }))
app.get('/api/v1/executions/:planHash', c => upstream(c, `/api/governed-execution/receipts/${encodeURIComponent(c.req.param('planHash'))}`))
startService(app, 4106)
export default app
