import { createService, startService } from '../../shared/service'

const app = createService({ name: 'spine-fabric', version: '2026-11-28.v1', owner: 'Context Platform', contract: 'spine-fabric-ledger.v1' })
const records = new Map([
  ['bor_account_0184', { id: 'bor_account_0184', class: 'Canonical Entity', title: 'Northwind Systems', version: 'v14', verification: 'sample_reconciled', sourceAuthority: 'Salesforce + Living KB' }],
  ['bor_decision_0312', { id: 'bor_decision_0312', class: 'Approved Decision', title: 'Platform boundary', version: 'v3', verification: 'sample_verified', sourceAuthority: 'One Access' }],
])
app.get('/api/v1/records', c => c.json({ state: 'sample', records: [...records.values()] }))
app.get('/api/v1/records/:id', c => {
  const record = records.get(c.req.param('id'))
  return record ? c.json({ state: 'sample', record }) : c.json({ error: 'record_not_found' }, 404)
})
startService(app, 4105)
export default app
