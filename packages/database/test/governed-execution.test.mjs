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

function seedLegacyReceipt(fixture, overrides = {}) {
  const row = receipt({ id: 'legacy-receipt', ...overrides })
  fixture.db.prepare('INSERT OR IGNORE INTO onboarding_plans (plan_hash) VALUES (?)').run(row.planHash)
  fixture.db.prepare(`INSERT INTO execution_receipts
    (id, plan_hash, provider, idempotency_key, stage, provider_receipt, independent_readback, canonical_version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(row.id, row.planHash, row.provider, row.idempotencyKey,
    row.stage, JSON.stringify(row.providerReceipt), JSON.stringify(row.independentReadback), row.canonicalVersion, row.createdAt, row.updatedAt)
  return fixture.db.prepare('SELECT * FROM execution_receipts WHERE id=?').get(row.id)
}

// Approximate a case-insensitive SQL scope comparison while retaining the real
// adapter's query/results path. Actual MySQL collation coverage lives separately.
function caseInsensitiveScopeQuery(query) {
  if (/^select /i.test(query.sql)) query.sql = query.sql.replace(/(`(?:tenant_id|workspace_id)` = \?)/g, '$1 COLLATE NOCASE')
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

test('governed receipts persist without an onboarding plan and the execution claim survives restart', async t => {
  const filename = temporaryFixture(t)
  let fixture = openFixture(filename)
  await fixture.store.putPlan(plan())
  await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
  assert.equal(await fixture.store.claimExecution(scope, 'fixture-plan-1'), true)
  let simulatedDispatchCount = 1
  await fixture.store.putReceipt(scope, receipt())
  assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM onboarding_plans').get().count, 0)
  assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM execution_receipts').get().count, 0)
  fixture.close()
  fixture = openFixture(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await fixture.store.getReceipt(scope, 'fixture-plan-1'), receipt())
  assert.equal((await fixture.store.getPlan('fixture-plan-1')).state, 'executing')
  await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'retry')
  if (await fixture.store.claimExecution(scope, 'fixture-plan-1')) simulatedDispatchCount++
  assert.equal(simulatedDispatchCount, 1)
})

test('an unmigrated database fails before claim without writing onboarding receipts', async t => {
  const fixture = openFixture(temporaryFixture(t), { governedReceipts: false })
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
  const missingTable = error => /no such table: governed_execution_receipts/.test(String(error.cause || error))
  await assert.rejects(fixture.store.getReceipt(scope, 'fixture-plan-1'), missingTable)
  await assert.rejects(fixture.store.putReceipt(scope, receipt()), missingTable)
  await assert.rejects(fixture.store.listReceipts(scope.tenantId, scope.workspaceId), missingTable)
  await assert.rejects(fixture.store.claimExecution(scope, 'fixture-plan-1'), missingTable)
  assert.equal((await fixture.store.getPlan('fixture-plan-1')).state, 'approved')
  assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM execution_receipts').get().count, 0)
})

test('a legacy collision arriving after preflight cannot win the execution claim', async t => {
  const filename = temporaryFixture(t)
  const concurrent = openFixture(filename)
  let injected = false
  const claimant = openFixture(filename, { beforeQuery: async (query, params) => {
    if (!injected && /^update /i.test(query.sql) && params[0] === 'executing') {
      injected = true
      seedLegacyReceipt(concurrent)
    }
  } })
  t.after(() => { claimant.close(); concurrent.close() })
  await claimant.store.putPlan(plan())
  await claimant.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
  await assert.rejects(claimant.store.claimExecution(scope, 'fixture-plan-1'), /legacy_governed_receipt_requires_review/)
  assert.equal(injected, true)
  assert.equal((await claimant.store.getPlan('fixture-plan-1')).state, 'approved')
  assert.equal(claimant.db.prepare('SELECT COUNT(*) AS count FROM governed_execution_receipts').get().count, 0)
})

for (const concurrentReceipt of [false, true]) {
  test(`an existing governed receipt prevents a fresh claim${concurrentReceipt ? ' when inserted after preflight' : ''}`, async t => {
    const filename = temporaryFixture(t)
    const concurrent = openFixture(filename)
    let injected = false
    const claimant = openFixture(filename, { beforeQuery: async (query, params) => {
      if (concurrentReceipt && !injected && /^update /i.test(query.sql) && params[0] === 'executing') {
        injected = true
        await concurrent.store.putReceipt(scope, receipt())
      }
    } })
    t.after(() => { claimant.close(); concurrent.close() })
    await claimant.store.putPlan(plan())
    await claimant.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
    if (!concurrentReceipt) await concurrent.store.putReceipt(scope, receipt())
    assert.equal(await claimant.store.claimExecution(scope, 'fixture-plan-1'), false)
    assert.equal(injected, concurrentReceipt)
    assert.equal((await claimant.store.getPlan('fixture-plan-1')).state, 'approved')
    assert.deepEqual(await claimant.store.getReceipt(scope, 'fixture-plan-1'), receipt())
  })
}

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

test('MySQL native receipt evidence preserves original provider payload and milliseconds across restart and update', async t => {
  const filename = temporaryFixture(t)
  let fixture = openFixture(filename)
  await fixture.store.putPlan(plan())
  const original = receipt({ createdAt: '2026-12-13T00:00:00.123Z', updatedAt: '2026-12-13T00:00:00.456Z' })
  await fixture.store.putReceipt({ ...scope, id: 'scope-smuggled', provider: 'scope-provider', planHash: 'scope-plan', idempotencyKey: 'scope-key', evidence: 'invalid' }, original)
  const stored = fixture.db.prepare('SELECT * FROM governed_execution_receipts').get()
  assert.equal(stored.evidence, 'observed')
  assert.deepEqual(JSON.parse(stored.provider_receipt), original.providerReceipt)
  assert.equal(stored.tenant_id, scope.tenantId)
  assert.equal(stored.workspace_id, scope.workspaceId)
  await assert.rejects(fixture.store.putReceipt(scope, { ...original, createdAt: '2026-12-13T00:00:00.124Z' }), /receipt_identity_conflict/)
  fixture.close()
  fixture = openFixture(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await fixture.store.getReceipt(scope, original.planHash), original)
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [original])
  const next = { ...original, stage: 'verifying_readback', independentReadback: { state: 'suspended' } }
  await fixture.store.putReceipt(scope, next)
  assert.deepEqual(await fixture.store.getReceipt(scope, original.planHash), next)
  assert.equal((await fixture.store.getReceipt(scope, original.planHash)).providerReceipt.evidence, 'provider-is-not-attestation')
})

test('native evidence is authoritative and invalid attestation fails closed without interpreting provider metadata', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  const original = receipt({ evidence: 'development_sample', providerReceipt: {
    evidence: 'observed', __spine_governed_receipt_v1: { version: 2, evidence: 'observed', payload: { untrusted: true } },
  } })
  await fixture.store.putReceipt(scope, original)
  assert.deepEqual(await fixture.store.getReceipt(scope, 'fixture-plan-1'), original)
  await assert.rejects(fixture.store.putReceipt(scope, receipt({ evidence: 'provider-attested' })), /receipt_evidence_invalid/)
  fixture.db.prepare('UPDATE governed_execution_receipts SET evidence=?').run('provider-attested')
  await assert.rejects(fixture.store.getReceipt(scope, 'fixture-plan-1'), /receipt_evidence_invalid/)
  await assert.rejects(fixture.store.listReceipts(scope.tenantId, scope.workspaceId), /receipt_evidence_invalid/)
})

test('scoped receipt APIs deny foreign parents and SQL enforces the complete governed parent key', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  await fixture.store.putReceipt(scope, receipt())
  for (const foreign of [{ ...scope, tenantId: 'other' }, { ...scope, workspaceId: 'other' }]) {
    await assert.rejects(fixture.store.getReceipt(foreign, 'fixture-plan-1'), /plan_not_found/)
    await assert.rejects(fixture.store.putReceipt(foreign, receipt()), /plan_not_found/)
    assert.deepEqual(await fixture.store.listReceipts(foreign.tenantId, foreign.workspaceId), [])
  }
  await assert.rejects(fixture.store.getReceipt(scope, 'missing-plan'), /plan_not_found/)
  await assert.rejects(fixture.store.putReceipt(scope, receipt({ planHash: 'missing-plan', idempotencyKey: 'missing-plan' })), /plan_not_found/)
  for (const [name, value] of [['tenant_id', 'other'], ['workspace_id', 'other'], ['plan_hash', 'orphan']]) {
    assert.throws(() => fixture.db.prepare(`UPDATE governed_execution_receipts SET ${name}=?`).run(value), /FOREIGN KEY/, name)
  }
  assert.deepEqual(await fixture.store.getReceipt(scope, 'fixture-plan-1'), receipt())
  const otherScope = { tenantId: 'other-tenant', workspaceId: 'other-workspace' }
  await fixture.store.putPlan(plan({ ...otherScope, planHash: 'other-scope-plan' }))
  const otherReceipt = receipt({ id: 'other-scope-receipt', planHash: 'other-scope-plan', idempotencyKey: 'other-scope-plan' })
  await fixture.store.putReceipt(otherScope, otherReceipt)
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [receipt()])
  assert.deepEqual(await fixture.store.listReceipts(otherScope.tenantId, otherScope.workspaceId), [otherReceipt])
  await assert.rejects(fixture.store.getReceipt(scope, 'other-scope-plan'), /plan_not_found/)
  const scopedReads = fixture.commands.filter(command => /^select /i.test(command.sql) && command.sql.includes('governed_execution_receipts'))
  assert(scopedReads.length > 0)
  assert(scopedReads.every(command => {
    const predicate = command.sql.split(/ where /i)[1] || ''
    return predicate.includes('tenant_id') && predicate.includes('workspace_id')
  }))
})

test('case-insensitive SQL matches never expose another exact signed scope through bindings or lists', async t => {
  const fixture = openFixture(temporaryFixture(t), { beforeQuery: caseInsensitiveScopeQuery })
  t.after(() => fixture.close())
  const binding = { id: 'fixture-binding', ...scope, providerId: 'fixture', subjectType: 'organization',
    subjectId: scope.tenantId, transport: 'mcp', capabilityId: 'fixture.suspend', lifecycleStage: 'authorized',
    oauthCustody: 'fixture', credentialRef: 'fixture://synthetic', readbackState: 'matched' }
  await fixture.store.putBinding(binding)
  await fixture.store.putPlan(plan())
  await fixture.store.putReceipt(scope, receipt())
  await fixture.store.appendSync({ originEventId: 'scope-check', ...scope, providerId: 'fixture', connectionId: binding.id,
    direction: 'outbound', state: 'projection_refreshed', planHash: 'fixture-plan-1' })
  assert.equal((await fixture.store.getBinding(scope.tenantId, scope.workspaceId, binding.id)).id, binding.id)
  for (const method of ['listBindings', 'listPlans', 'listReceipts', 'listSync']) {
    assert.equal((await fixture.store[method](scope.tenantId, scope.workspaceId)).length, 1, method)
  }
  for (const alias of [{ ...scope, tenantId: scope.tenantId.toUpperCase() }, { ...scope, workspaceId: scope.workspaceId.toUpperCase() }]) {
    assert.equal(fixture.db.prepare('SELECT count(*) AS count FROM governed_action_plans WHERE tenant_id = ? COLLATE NOCASE AND workspace_id = ? COLLATE NOCASE').get(alias.tenantId, alias.workspaceId).count, 1)
    assert.equal(await fixture.store.getBinding(alias.tenantId, alias.workspaceId, binding.id), null)
    for (const method of ['listBindings', 'listPlans', 'listReceipts', 'listSync']) {
      assert.deepEqual(await fixture.store[method](alias.tenantId, alias.workspaceId), [], method)
    }
    await assert.rejects(fixture.store.getReceipt(alias, 'fixture-plan-1'), /plan_not_found/)
    assert.equal(await fixture.store.claimExecution(alias, 'fixture-plan-1'), false)
  }
})

test('legacy list holds use exact joined scope and cannot hide a later exact match', async t => {
  const fixture = openFixture(temporaryFixture(t), { beforeQuery: caseInsensitiveScopeQuery })
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  await fixture.store.putReceipt(scope, receipt())
  await fixture.store.putPlan(plan({ planHash: 'case-aliased-plan', tenantId: scope.tenantId.toUpperCase() }))
  seedLegacyReceipt(fixture, { id: 'case-aliased-legacy', planHash: 'case-aliased-plan', idempotencyKey: 'case-aliased-plan' })
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [receipt()])
  seedLegacyReceipt(fixture)
  await assert.rejects(fixture.store.listReceipts(scope.tenantId, scope.workspaceId), /legacy_governed_receipt_requires_review/)
  const legacyRead = fixture.commands.filter(command => command.sql.includes('inner join')).at(-1)
  assert(!/\blimit\b/i.test(legacyRead.sql))
})

test('mixed-collation legacy lists retain hash aliases and exact scope without changing historical rows', async t => {
  const fixture = openFixture(temporaryFixture(t), { beforeQuery: async query => {
    // Model the actual schema boundary: 0001 uses utf8mb4_unicode_ci, while
    // 0004 inherits the database collation. SQLite cannot raise this MySQL error.
    if (/`execution_receipts`\.`plan_hash`\s*=\s*`governed_action_plans`\.`plan_hash`/i.test(query.sql)) {
      throw Object.assign(new Error('Illegal mix of collations for operation ='), { code: 'ER_CANT_AGGREGATE_2COLLATIONS', errno: 1267 })
    }
    caseInsensitiveScopeQuery(query)
    // Approximate the legacy column's existing ASCII case-alias semantics for
    // parameter reads as well as the explicitly collated join in the fixture.
    query.sql = query.sql.replace(/(`execution_receipts`\.`plan_hash` = \?)/g, '$1 COLLATE NOCASE')
  } })
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  await fixture.store.putReceipt(scope, receipt())
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [receipt()])
  const legacy = seedLegacyReceipt(fixture, { planHash: 'FIXTURE-PLAN-1', idempotencyKey: 'FIXTURE-PLAN-1' })
  await assert.rejects(fixture.store.getReceipt(scope, 'fixture-plan-1'), /legacy_governed_receipt_requires_review/)
  await assert.rejects(fixture.store.listReceipts(scope.tenantId, scope.workspaceId), /legacy_governed_receipt_requires_review/)
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId.toUpperCase(), scope.workspaceId), [])
  assert.deepEqual(fixture.db.prepare('SELECT * FROM execution_receipts WHERE id=?').get(legacy.id), legacy)
})

test('a case-aliased persisted receipt fails closed instead of appearing missing', async t => {
  const fixture = openFixture(temporaryFixture(t), { beforeQuery: caseInsensitiveScopeQuery })
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  await fixture.store.putReceipt(scope, receipt())
  // SQLite's exact FK differs from a case-insensitive MySQL FK. Construct the
  // alias fixture explicitly, without claiming that SQLite validates MySQL DDL.
  fixture.db.exec('PRAGMA foreign_keys=OFF')
  for (const [column, value] of [['tenant_id', scope.tenantId], ['workspace_id', scope.workspaceId]]) {
    fixture.db.prepare(`UPDATE governed_execution_receipts SET ${column}=?`).run(value.toUpperCase())
    await assert.rejects(fixture.store.getReceipt(scope, 'fixture-plan-1'), /receipt_scope_conflict/)
    await assert.rejects(fixture.store.putReceipt(scope, receipt()), /receipt_scope_conflict/)
    await assert.rejects(fixture.store.claimExecution(scope, 'fixture-plan-1'), /receipt_scope_conflict/)
    assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [])
    const storedAlias = { ...scope, [column === 'tenant_id' ? 'tenantId' : 'workspaceId']: value.toUpperCase() }
    assert.deepEqual(await fixture.store.listReceipts(storedAlias.tenantId, storedAlias.workspaceId), [])
    fixture.db.prepare(`UPDATE governed_execution_receipts SET ${column}=?`).run(value)
  }
  fixture.db.exec('PRAGMA foreign_keys=ON')
  assert.deepEqual(await fixture.store.getReceipt(scope, 'fixture-plan-1'), receipt())
})

for (const alreadyCopied of [false, true]) {
  test(`legacy receipt collision requires explicit review${alreadyCopied ? ' even when a new receipt exists' : ''}`, async t => {
    const filename = temporaryFixture(t)
    let fixture = openFixture(filename)
    await fixture.store.putPlan(plan())
    if (alreadyCopied) await fixture.store.putReceipt(scope, receipt())
    const legacy = seedLegacyReceipt(fixture, { providerReceipt: { __spine_governed_receipt_v1: { version: 1, evidence: 'observed', payload: { legacy: true } } } })
    await fixture.store.markApproved('fixture-plan-1', 'reviewer', 'reviewed')
    fixture.close()
    fixture = openFixture(filename)
    t.after(() => fixture.close())
    await assert.rejects(fixture.store.getReceipt(scope, 'fixture-plan-1'), /legacy_governed_receipt_requires_review/)
    await assert.rejects(fixture.store.putReceipt(scope, receipt()), /legacy_governed_receipt_requires_review/)
    await assert.rejects(fixture.store.listReceipts(scope.tenantId, scope.workspaceId), /legacy_governed_receipt_requires_review/)
    await assert.rejects(fixture.store.claimExecution(scope, 'fixture-plan-1'), /legacy_governed_receipt_requires_review/)
    assert.equal((await fixture.store.getPlan('fixture-plan-1')).state, 'approved')
    for (const foreign of [{ ...scope, tenantId: 'other' }, { ...scope, workspaceId: 'other' }]) {
      await assert.rejects(fixture.store.getReceipt(foreign, 'fixture-plan-1'), /plan_not_found/)
      await assert.rejects(fixture.store.putReceipt(foreign, receipt()), /plan_not_found/)
      assert.deepEqual(await fixture.store.listReceipts(foreign.tenantId, foreign.workspaceId), [])
      assert.equal(await fixture.store.claimExecution(foreign, 'fixture-plan-1'), false)
    }
    assert.deepEqual(fixture.db.prepare('SELECT * FROM execution_receipts WHERE id=?').get(legacy.id), legacy)
    assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM governed_execution_receipts').get().count, Number(alreadyCopied))
  })
}

test('unrelated onboarding receipt remains readable and does not block new governed receipts', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  const legacy = seedLegacyReceipt(fixture, { planHash: 'onboarding-only', idempotencyKey: 'onboarding-only', providerReceipt: { evidence: 'observed', original: true } })
  await fixture.store.putPlan(plan())
  await fixture.store.putReceipt(scope, receipt())
  assert.deepEqual(await fixture.store.listReceipts(scope.tenantId, scope.workspaceId), [receipt()])
  assert.deepEqual(await fixture.store.getReceipt(scope, 'fixture-plan-1'), receipt())
  assert.deepEqual(fixture.db.prepare('SELECT * FROM execution_receipts WHERE id=?').get(legacy.id), legacy)
  assert.throws(() => fixture.db.prepare('UPDATE execution_receipts SET plan_hash=?').run('nonexistent-onboarding-plan'), /FOREIGN KEY/)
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
    await store.putReceipt(scope, checkpoint)
    await assert.rejects(store.getReceipt({ ...scope, tenantId: 'other' }, checkpoint.planHash), /plan_not_found/)
    await assert.rejects(store.putReceipt({ ...scope, workspaceId: 'other' }, checkpoint), /plan_not_found/)
    assert.deepEqual(await store.listReceipts('other', scope.workspaceId), [])
    await assert.rejects(store.putReceipt(scope, { ...checkpoint, evidence: 'invalid' }), /receipt_evidence_invalid/)
    assert.deepEqual(await store.putReceipt(scope, receipt()), checkpoint)
    await assert.rejects(store.putReceipt(scope, { ...checkpoint, stage: 'reconciled', canonicalVersion: 'forged' }), /receipt_proof_conflict/)
    assert.deepEqual(await store.putReceipt(scope, { ...checkpoint, stage: 'reconciled' }), { ...checkpoint, stage: 'reconciled' })
    await store.putPlan(plan({ planHash: 'retained-plan' }))
    await store.markApproved('retained-plan', 'reviewer', 'reviewed')
    await store.putReceipt(scope, receipt({ id: 'retained-receipt', planHash: 'retained-plan', idempotencyKey: 'retained-plan' }))
    assert.equal(await store.claimExecution(scope, 'retained-plan'), false)
    assert.equal((await store.getPlan('retained-plan')).state, 'approved')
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
  await winner.store.putPlan(plan())
  await winner.store.putReceipt(scope, receipt())
  const staleWrite = stale.store.putReceipt(scope, receipt({ stage: 'readback_failed', independentReadback: { state: 'mismatch' } }))
  await started
  const checkpoint = receipt({ stage: 'verifying_readback', independentReadback: { state: 'suspended', revision: 4 }, canonicalVersion: 'fixture-v4', updatedAt: '2026-12-13T00:01:00.000Z' })
  await winner.store.putReceipt(scope, checkpoint)
  releaseStale()
  assert.deepEqual(await staleWrite, checkpoint)
  await assert.rejects(winner.store.putReceipt(scope, { ...checkpoint, stage: 'reconciled', independentReadback: { state: 'forged' } }), /receipt_proof_conflict/)
  await assert.rejects(winner.store.putReceipt(scope, { ...checkpoint, stage: 'reconciled', evidence: 'development_sample' }), /receipt_identity_conflict/)
  const final = await winner.store.putReceipt(scope, { ...checkpoint, stage: 'reconciled', updatedAt: '2026-12-13T00:02:00.000Z' })
  assert.deepEqual(final, { ...checkpoint, stage: 'reconciled' })
  assert.deepEqual(await stale.store.putReceipt(scope, receipt()), final)
  assert.deepEqual(await winner.store.getReceipt(scope, 'fixture-plan-1'), final)
})

test('SQL duplicate receipt identity never modifies another receipt', async t => {
  const fixture = openFixture(temporaryFixture(t))
  t.after(() => fixture.close())
  await fixture.store.putPlan(plan())
  await fixture.store.putPlan(plan({ planHash: 'other-plan' }))
  await fixture.store.putReceipt(scope, receipt())
  await assert.rejects(fixture.store.putReceipt(scope, receipt({ planHash: 'other-plan' })), /receipt_identity_conflict/)
  await assert.rejects(fixture.store.putReceipt(scope, receipt({ planHash: 'other-plan', idempotencyKey: 'other-plan' })), /receipt_identity_conflict/)
  await assert.rejects(fixture.store.putReceipt(scope, receipt({ provider: 'other-provider' })), /receipt_identity_conflict/)
  await assert.rejects(fixture.store.putReceipt(scope, receipt({ id: 'other-id', idempotencyKey: 'other-key' })), /receipt_identity_conflict/)
  assert.deepEqual(await fixture.store.getReceipt(scope, 'fixture-plan-1'), receipt())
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
