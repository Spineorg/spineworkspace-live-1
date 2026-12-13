import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openGovernedSqlFixture } from './fixtures/governed-sql-fixture.mjs'
import { tsImport } from 'tsx/esm/api'

const { MysqlExecutionStore, createGovernedExecutionStore, resetGovernedExecutionPreview } = await tsImport('../src/governed-execution.ts', import.meta.url)
const openFixture = (filename, options = {}) => openGovernedSqlFixture(filename, { Store: MysqlExecutionStore, ...options })
const scope = { tenantId: 'fixture-tenant', workspaceId: 'fixture-workspace' }
const timestamp = '2026-12-13T00:00:00.000Z'
const plan = (overrides = {}) => ({ planHash: 'fixture-plan-1', ...scope, bindingId: 'fixture-binding', capabilityId: 'fixture.suspend', operation: 'fixture.suspend', payload: { id: 'fixture-target' }, expectedState: { state: 'suspended' }, state: 'proposal', correlationId: 'fixture-correlation', createdBy: 'fixture-actor', approvedBy: null, auditReason: null, createdAt: timestamp, updatedAt: timestamp, ...overrides })
const receipt = (overrides = {}) => ({ id: 'fixture-receipt', planHash: 'fixture-plan-1', provider: 'fixture', idempotencyKey: 'fixture-plan-1', stage: 'executing', evidence: 'observed', providerReceipt: { id: 'ack', evidence: 'provider-is-not-attestation' }, independentReadback: null, canonicalVersion: null, createdAt: timestamp, updatedAt: timestamp, ...overrides })

function temporaryFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'spine-execution-claim-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return join(directory, 'fixture.sqlite')
}

test('durable SQL claim has one winner across two stores, refuses other scopes and cannot be reset by stale approval', async t => {
  const filename = temporaryFixture(t)
  const first = openFixture(filename)
  const second = openFixture(filename)
  t.after(() => { first.close(); second.close() })
  await first.store.putPlan(plan())
  assert.equal(await first.store.claimExecution(scope, 'fixture-plan-1'), false)
  await first.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
  assert.equal(await first.store.claimExecution({ ...scope, tenantId: 'other' }, 'fixture-plan-1'), false)
  assert.equal(await first.store.claimExecution({ ...scope, workspaceId: 'other' }, 'fixture-plan-1'), false)
  assert.deepEqual(await Promise.all([first.store.claimExecution(scope, 'fixture-plan-1'), second.store.claimExecution(scope, 'fixture-plan-1')]), [true, false])
  await second.store.markApproved('fixture-plan-1', 'stale-reviewer', 'stale')
  await second.store.markRejected('fixture-plan-1', 'stale-reviewer', 'stale')
  assert.equal((await first.store.getPlan('fixture-plan-1')).state, 'executing')
  assert.equal((await first.store.getPlan('fixture-plan-1')).approvedBy, 'reviewer')
  assert.equal(await second.store.claimExecution(scope, 'fixture-plan-1'), false)
})

test('claim survives database restart and receipt persistence failure without authorizing redispatch', async t => {
  const filename = temporaryFixture(t)
  let fixture = openFixture(filename, { receiptForeignKey: true })
  await fixture.store.putPlan(plan())
  await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
  assert.equal(await fixture.store.claimExecution(scope, 'fixture-plan-1'), true)
  let simulatedDispatchCount = 1
  // Mirrors the currently reviewed MySQL onboarding-only receipt FK. Do not invent
  // an onboarding record to hide this distinct governed-plan persistence blocker.
  await assert.rejects(fixture.store.putReceipt(receipt()), error => /FOREIGN KEY/.test(String(error.cause || error)))
  fixture.close()
  fixture = openFixture(filename, { receiptForeignKey: true })
  t.after(() => fixture.close())
  assert.equal(await fixture.store.getReceipt('fixture-plan-1'), null)
  assert.equal((await fixture.store.getPlan('fixture-plan-1')).state, 'executing')
  await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'retry')
  if (await fixture.store.claimExecution(scope, 'fixture-plan-1')) simulatedDispatchCount++
  assert.equal(simulatedDispatchCount, 1)
})

test('SQL plan hashes bind every immutable field while preserving the existing execution state', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  for (const [field, value] of Object.entries({ tenantId: 'other', workspaceId: 'other', bindingId: 'other', operation: 'other', capabilityId: 'other', correlationId: 'other', createdBy: 'other', createdAt: '2026-12-14T00:00:00.000Z', payload: { other: true }, expectedState: { other: true } })) {
    await assert.rejects(fixture.store.putPlan(plan({ [field]: value })), /plan_hash_conflict/, field)
  }
  // MySQL JSON key order and TIMESTAMP second precision must not cause false conflicts.
  await fixture.store.putPlan(plan({ createdAt: '2026-12-13T00:00:00.999Z' }))
  await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
  await fixture.store.claimExecution(scope, 'fixture-plan-1')
  assert.equal((await fixture.store.putPlan(plan())).state, 'executing')
})

test('MySQL receipt metadata preserves server evidence and original provider payload across restart and update', async t => {
  const filename = temporaryFixture(t)
  let fixture = openFixture(filename)
  await fixture.store.putPlan(plan())
  const original = receipt()
  await fixture.store.putReceipt(original)
  fixture.close()
  fixture = openFixture(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await fixture.store.getReceipt(original.planHash), original)
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [original])
  const next = receipt({ stage: 'verifying_readback', independentReadback: { state: 'suspended' } })
  await fixture.store.putReceipt(next)
  assert.deepEqual(await fixture.store.getReceipt(original.planHash), next)
  assert.equal((await fixture.store.getReceipt(original.planHash)).providerReceipt.evidence, 'provider-is-not-attestation')
})

test('legacy provider evidence cannot upgrade server attestation and malformed reserved metadata fails closed', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  await fixture.store.putReceipt(receipt())
  fixture.db.prepare('UPDATE execution_receipts SET provider_receipt=?').run(JSON.stringify({ evidence: 'observed', id: 'legacy' }))
  assert.equal((await fixture.store.getReceipt('fixture-plan-1')).evidence, 'development_sample')
  fixture.db.prepare('UPDATE execution_receipts SET provider_receipt=?').run(JSON.stringify({ __spine_governed_receipt_v1: { version: 2, evidence: 'observed', payload: {} } }))
  await assert.rejects(fixture.store.getReceipt('fixture-plan-1'), /receipt_metadata_invalid/)
})

test('memory claim and immutable-plan contract agree with the durable adapter', async () => {
  const prior = { NODE_ENV: process.env.NODE_ENV, GOVERNED_EXECUTION_PERSISTENCE: process.env.GOVERNED_EXECUTION_PERSISTENCE, REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT }
  try {
    process.env.NODE_ENV = 'test'
    process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
    delete process.env.REPLIT_DEPLOYMENT
    resetGovernedExecutionPreview()
    const store = createGovernedExecutionStore()
    await store.putPlan(plan())
    const replay = await store.putPlan(plan())
    replay.operation = 'mutated-through-return'
    assert.equal((await store.getPlan('fixture-plan-1')).operation, plan().operation)
    await assert.rejects(store.putPlan(plan({ operation: 'other' })), /plan_hash_conflict/)
    await store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
    assert.deepEqual(await Promise.all(Array.from({ length: 10 }, () => store.claimExecution(scope, 'fixture-plan-1'))), [true, ...Array(9).fill(false)])
    await store.markApproved('fixture-plan-1', 'other', 'stale')
    assert.equal((await store.getPlan('fixture-plan-1')).state, 'executing')
    const checkpoint = receipt({ stage: 'verifying_readback', independentReadback: { state: 'suspended' }, canonicalVersion: 'fixture-v1' })
    await store.putReceipt(checkpoint)
    assert.deepEqual(await store.putReceipt(receipt()), checkpoint)
    await assert.rejects(store.putReceipt({ ...checkpoint, stage: 'reconciled', canonicalVersion: 'forged' }), /receipt_proof_conflict/)
    assert.deepEqual(await store.putReceipt({ ...checkpoint, stage: 'reconciled' }), { ...checkpoint, stage: 'reconciled' })
  } finally {
    resetGovernedExecutionPreview()
    for (const [key, value] of Object.entries(prior)) if (value === undefined) delete process.env[key]; else process.env[key] = value
  }
})

test('atomic SQL checkpoint defeats an already-started stale writer and finalizes only the same proof', async t => {
  const filename = temporaryFixture(t)
  let releaseStale
  let announceStale
  const held = new Promise(resolve => { releaseStale = resolve })
  const started = new Promise(resolve => { announceStale = resolve })
  const stale = openFixture(filename, { beforeQuery: async (query, params) => {
    if (/^update /i.test(query.sql) && params[0] === 'readback_failed') {
      announceStale()
      await held
    }
  } })
  const winner = openFixture(filename)
  t.after(() => { stale.close(); winner.close() })
  await winner.store.putReceipt(receipt())
  const staleWrite = stale.store.putReceipt(receipt({ stage: 'readback_failed', independentReadback: { state: 'mismatch' } }))
  await started
  const checkpoint = receipt({ stage: 'verifying_readback', independentReadback: { state: 'suspended', revision: 4 }, canonicalVersion: 'fixture-v4', updatedAt: '2026-12-13T00:01:00.000Z' })
  await winner.store.putReceipt(checkpoint)
  releaseStale()
  assert.deepEqual(await staleWrite, checkpoint)
  await assert.rejects(winner.store.putReceipt({ ...checkpoint, stage: 'reconciled', independentReadback: { state: 'forged' } }), /receipt_proof_conflict/)
  await assert.rejects(winner.store.putReceipt({ ...checkpoint, stage: 'reconciled', evidence: 'development_sample' }), /receipt_identity_conflict/)
  const final = await winner.store.putReceipt({ ...checkpoint, stage: 'reconciled', updatedAt: '2026-12-13T00:02:00.000Z' })
  assert.deepEqual(final, { ...checkpoint, stage: 'reconciled' })
  assert.deepEqual(await stale.store.putReceipt(receipt()), final)
  assert.deepEqual(await winner.store.getReceipt('fixture-plan-1'), final)
})

test('SQL duplicate receipt identity never modifies another receipt', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  await fixture.store.putReceipt(receipt())
  await assert.rejects(fixture.store.putReceipt(receipt({ planHash: 'other-plan' })), /receipt_identity_conflict/)
  await assert.rejects(fixture.store.putReceipt(receipt({ provider: 'other-provider' })), /receipt_identity_conflict/)
  await assert.rejects(fixture.store.putReceipt(receipt({ id: 'other-id', idempotencyKey: 'other-key' })), /receipt_identity_conflict/)
  assert.deepEqual(await fixture.store.getReceipt('fixture-plan-1'), receipt())
})


test('durable sync journal replay handles the driver error cause and preserves one scoped origin', async t => {
  const filename = temporaryFixture(t)
  let fixture = openFixture(filename)
  const event = { originEventId: 'fixture-plan-1:projection', ...scope, providerId: 'fixture', connectionId: 'fixture-binding', direction: 'outbound', state: 'projection_refreshed', planHash: 'fixture-plan-1' }
  const original = await fixture.store.appendSync(event)
  fixture.close()
  fixture = openFixture(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await fixture.store.appendSync(event), original)
  assert.equal((await fixture.store.listSync(scope.tenantId, scope.workspaceId)).length, 1)
})
