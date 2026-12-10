import { createService, startService } from '../../shared/service'

const app = createService({ name: 'execution', version: '2026-11-28.v1', owner: 'Governed Execution', contract: 'governed-execution.v1' })
const executions = new Map<string, { planHash: string; stage: string; reason?: string }>([['8f3a…91c2', { planHash: '8f3a…91c2', stage: 'awaiting_approval' }]])
app.post('/api/v1/executions/:planHash/approve', async c => {
  const planHash = c.req.param('planHash')
  const body = await c.req.json().catch(() => ({})) as { reason?: string }
  if (!body.reason?.trim()) return c.json({ error: 'audit_reason_required', dispatched: false }, 400)
  const current = executions.get(planHash)
  if (!current || current.stage !== 'awaiting_approval') return c.json({ error: 'plan_not_pending', dispatched: false }, 409)
  executions.set(planHash, { planHash, stage: 'executing', reason: body.reason.trim() })
  return c.json({ planHash, stage: 'executing', readbackRequired: true })
})
app.post('/api/v1/executions/:planHash/readback', c => {
  const current = executions.get(c.req.param('planHash'))
  if (!current || current.stage !== 'executing') return c.json({ error: 'execution_not_ready_for_readback', reconciled: false }, 409)
  current.stage = 'reconciled'
  return c.json({ planHash: current.planHash, stage: 'reconciled', match: 'sample_receipt_and_readback_match', canonicalVersion: 'spine.binding.v15' })
})
app.get('/api/v1/executions/:planHash', c => {
  const current = executions.get(c.req.param('planHash'))
  return current ? c.json(current) : c.json({ error: 'execution_not_found' }, 404)
})
startService(app, 4106)
export default app
