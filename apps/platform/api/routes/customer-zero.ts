import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { CUSTOMER_ZERO_TENANT_ID } from '../../../../packages/types/src/customer-zero'
import { customerZeroWorkspaceId } from '../../../../contracts/customer-zero-blueprint'
import { assignCustomerZeroObjective, getCustomerZeroActivationProjection, getCustomerZeroRecords, runCustomerZeroOperation } from '../services/customer-zero'
import { resolveOneAuthPrincipal } from '../services/one-auth'
import { workbenchCors } from '../lib/workbench-cors'

const runSchema = z.object({
  kind: z.enum(['workflow', 'sync', 'automation']),
  operationId: z.string().trim().min(2).max(120),
})
const objectiveSchema = z.object({ objective: z.string().trim().min(12).max(2000) })

function previewAvailable() {
  return process.env.CUSTOMER_ZERO_PREVIEW === '1' &&
    process.env.REPLIT_DEPLOYMENT !== '1' &&
    process.env.NODE_ENV !== 'production'
}

// A request with an Origin reaches this point only when workbenchCors found it
// same-origin or allowlisted. An origin-less request is refused unless it is a
// read that is either a same-origin browser fetch or navigation (browsers omit
// Origin on those and send Sec-Fetch-Site) or carries a verified One Auth
// principal in the exact Customer Zero tenant and workspace. Origin and Fetch
// Metadata are browser-context signals, not authentication: a non-browser client
// can set either. Production exposure is closed by previewAvailable(), not here.
async function originlessReadPermitted(c: Context) {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return false
  if (c.req.header('sec-fetch-site') === 'same-origin') return true
  if (!c.req.header('authorization')) return false
  const { principal } = await resolveOneAuthPrincipal(c.req.raw)
  return principal?.tenantId === CUSTOMER_ZERO_TENANT_ID && principal.workspaceId === customerZeroWorkspaceId
}

export const customerZeroRoutes = new Hono()

customerZeroRoutes.use('*', workbenchCors)
customerZeroRoutes.use('*', async (c, next) => {
  if (!previewAvailable()) return c.json({ state: 'configuration_required', reason: 'customer_zero_preview_not_enabled', evidence: 'not_observed' }, 503)
  if (!c.req.header('origin') && !(await originlessReadPermitted(c))) return c.json({ state: 'origin_required', reason: 'origin_required', evidence: 'not_observed' }, 403)
  await next()
})

customerZeroRoutes.get('/activation', c => c.json(getCustomerZeroActivationProjection()))
customerZeroRoutes.get('/fabric', c => c.json(getCustomerZeroActivationProjection().fabric))

customerZeroRoutes.get('/records', c => {
  const accountId = c.req.query('accountId')
  if (!accountId) return c.json({ state: 'invalid_params', reason: 'account_id_required' }, 400)
  const filtered = getCustomerZeroRecords(accountId, c.req.query('entityType'))
  return c.json({ evidence: 'synthetic_fixture', providerContact: false, total: filtered.length, records: filtered.slice(0, 100) })
})

customerZeroRoutes.post('/runs', bodyLimit({ maxSize: 16 * 1024, onError: c => c.body(null, 413) }), async c => {
  const parsed = runSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ state: 'invalid_params', issues: parsed.error.issues }, 400)
  try {
    const result = await runCustomerZeroOperation(parsed.data.kind, parsed.data.operationId)
    return c.json({ state: result.run.state, evidence: 'synthetic_fixture', providerDispatched: false, ...result }, 201)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'agentic_run_failed'
    return c.json({ state: reason === 'agentic_operation_not_found' ? 'not_found' : 'run_rejected', reason }, reason === 'agentic_operation_not_found' ? 404 : 400)
  }
})

customerZeroRoutes.post('/objective', bodyLimit({ maxSize: 16 * 1024, onError: c => c.body(null, 413) }), async c => {
  const parsed = objectiveSchema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ state: 'invalid_params', issues: parsed.error.issues }, 400)
  const result = assignCustomerZeroObjective(parsed.data.objective)
  return c.json({ state: 'awaiting_human_approval', evidence: 'synthetic_fixture', providerDispatched: false, ...result }, 201)
})

customerZeroRoutes.get('/handover.csv', c => {
  const projection = getCustomerZeroActivationProjection()
  const escape = (value: unknown) => `"${String(value).replaceAll('"', '""')}"`
  const rows = [
    ['Domain', 'Schema', 'Data', 'UI', 'Twin', 'Workflow', 'Sync', 'Live provider proof', 'Connectors', 'Entities'],
    ...projection.domains.map(domain => [domain.label, domain.checks.schema, domain.checks.data, domain.checks.ui, domain.checks.twin, domain.checks.workflow, domain.checks.sync, domain.checks.proof, domain.connectors.join(' | '), domain.entities.join(' | ')]),
  ]
  c.header('content-type', 'text/csv; charset=utf-8')
  c.header('content-disposition', 'attachment; filename="Spine InnovTech Customer Zero Domain Handover.csv"')
  return c.body(rows.map(row => row.map(escape).join(',')).join('\n'))
})
