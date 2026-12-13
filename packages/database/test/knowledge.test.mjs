import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { tsImport } from 'tsx/esm/api'
import { openKnowledgeSqlFixture } from './fixtures/knowledge-sql-fixture.mjs'

const { MysqlVersionedKnowledgeStore } = await tsImport('../src/knowledge.ts', import.meta.url)
const { applySyncPage, getResumePosition, enqueueRetry, runDueRetries } = await tsImport('../../../services/knowledge/src/sync/service.ts', import.meta.url)
const { readVersionedKnowledge } = await tsImport('../../../services/knowledge/src/search/versioned-read.ts', import.meta.url)
const root = fileURLToPath(new URL('../../../', import.meta.url))
const scope = { tenantId: 'tenant-knowledge-fixture', workspaceId: 'workspace-knowledge-fixture' }
const reader = { ...scope, actorId: 'reader-fixture' }
const authority = { ...scope, userId: reader.actorId, role: 'reader' }
const source = { ...scope, sourceId: 'repository-fixture' }
const commitA = 'a'.repeat(40), commitB = 'b'.repeat(40), fingerprint = 'f'.repeat(64)
const metadata = { sourceFingerprint: fingerprint, sourceHistory: { headSha: commitB, commits: [commitA, commitB] } }
const event = (revision = 1, options = {}) => ({
  schemaVersion: 1, eventId: `event-${revision}`, sourcePosition: revision,
  verification: { kind: 'synthetic_fixture', verified: true, fixtureId: 'knowledge-durable-test' },
  record: { schemaVersion: 1, ...source, id: 'fixture-document', revision, category: 'knowledge', approval: 'approved',
    title: 'Synthetic source', text: `Revision ${revision}`, access: { scope: 'organization', ownerActorId: 'fixture-owner', allowedActorIds: [reader.actorId] },
    provenance: { sourceUrl: 'https://fixture.test/repository', sourceRevision: String(revision), link: 'https://fixture.test/repository/document' },
    updatedAt: '2026-12-13T00:00:00.999Z', ...options },
})
const page = (events = [event()], options = {}) => ({ source, fromPosition: 0, throughPosition: Math.max(0, ...events.map(item => item.sourcePosition)), complete: true, events, ...options })
function pathFor(t) {
  const directory = mkdtempSync(join(tmpdir(), 'spine-knowledge-sql-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return join(directory, 'knowledge.sqlite')
}
const open = (filename, options = {}) => openKnowledgeSqlFixture(filename, { Store: MysqlVersionedKnowledgeStore, scope, ...options })

test('records, receipts and pinned checkpoint lineage commit together and survive process restart', async t => {
  const filename = pathFor(t)
  let fixture = open(filename)
  assert.deepEqual(await applySyncPage(fixture.store, page([event()], { ...metadata, throughPosition: 1 })), { applied: 1, duplicates: 0, stale: 0 })
  const original = await fixture.store.snapshot()
  assert.equal(original.records.length, 1)
  assert.equal(original.receipts.length, 1)
  assert.deepEqual(original.checkpoints, [{ ...source, ...metadata, highWatermark: 1 }])
  fixture.close()
  const childCode = `import { tsImport } from 'tsx/esm/api';
    import { openKnowledgeSqlFixture } from ${JSON.stringify(new URL('./fixtures/knowledge-sql-fixture.mjs', import.meta.url).href)};
    const { MysqlVersionedKnowledgeStore } = await tsImport(${JSON.stringify(new URL('../src/knowledge.ts', import.meta.url).href)}, import.meta.url);
    const fixture = openKnowledgeSqlFixture(${JSON.stringify(filename)}, {Store: MysqlVersionedKnowledgeStore, scope: ${JSON.stringify(scope)}});
    try { process.stdout.write(JSON.stringify(await fixture.store.snapshot())); } finally { fixture.close(); }`
  const restarted = spawnSync(process.execPath, ['--input-type=module', '-e', childCode], { cwd: root, encoding: 'utf8' })
  assert.equal(restarted.status, 0, restarted.stderr)
  assert.deepEqual(JSON.parse(restarted.stdout), original)
  fixture = open(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await applySyncPage(fixture.store, page([event(), event(2)], metadata)), { applied: 1, duplicates: 1, stale: 0 })
  assert.deepEqual(await getResumePosition(fixture.store, source, 1), { highWatermark: 2, fromPosition: 1 })
  assert.equal((await fixture.store.listLatest(reader))[0].revision, 2)
  assert.deepEqual((await fixture.store.snapshot()).checkpoints[0].sourceHistory, metadata.sourceHistory)
})

test('two adapter instances serialize overlapping pages and preserve one receipt per event', async t => {
  const filename = pathFor(t)
  const first = open(filename), second = open(filename)
  t.after(() => { first.close(); second.close() })
  const results = await Promise.all([applySyncPage(first.store, page()), applySyncPage(second.store, page())])
  assert.equal(results.reduce((sum, result) => sum + result.applied, 0), 1)
  assert.equal(results.reduce((sum, result) => sum + result.duplicates, 0), 1)
  const state = await second.store.snapshot()
  assert.equal(state.records.length, 1)
  assert.equal(state.receipts.length, 1)
  assert.equal(state.checkpoints[0].highWatermark, 1)
})

test('latest selection retains denial states so approved reads never resurrect older revisions', async t => {
  const fixture = open(pathFor(t))
  t.after(() => fixture.close())
  const sequence = [event(), event(2, { approval: 'pending' }), event(3, { approval: 'revoked' }), event(4, { approval: 'tombstone', text: '' })]
  for (const item of sequence) {
    await applySyncPage(fixture.store, page([item]))
    assert.deepEqual((await fixture.store.listLatest(reader)).map(record => [record.revision, record.approval]), [[item.record.revision, item.record.approval]])
    const read = await readVersionedKnowledge('get_my_continuity', {}, authority, fixture.store)
    assert.equal(read.count, item.record.approval === 'approved' ? 1 : 0)
  }
  await applySyncPage(fixture.store, page([event(5, { access: { scope: 'personal', ownerActorId: 'another-actor', allowedActorIds: [reader.actorId] } })]))
  assert.equal((await readVersionedKnowledge('get_my_continuity', {}, authority, fixture.store)).count, 0)
  assert.equal((await readVersionedKnowledge('get_my_continuity', {}, { ...authority, userId: 'another-actor' }, fixture.store)).count, 1)
})

test('workspace capabilities isolate transactions and exact case-variant scopes', async t => {
  const filename = pathFor(t)
  const first = open(filename)
  const otherScope = { ...scope, tenantId: scope.tenantId.toUpperCase() }
  const other = open(filename, { scope: otherScope })
  t.after(() => { first.close(); other.close() })
  await applySyncPage(first.store, page())
  assert.deepEqual(await other.store.listLatest({ ...otherScope, actorId: reader.actorId }), [])
  const otherEvent = event(1, { ...otherScope, text: 'Different scoped data' })
  await applySyncPage(other.store, page([otherEvent], { source: { ...source, ...otherScope } }))
  assert.equal((await first.store.listLatest(reader))[0].text, 'Revision 1')
  assert.equal((await other.store.listLatest({ ...otherScope, actorId: reader.actorId }))[0].text, 'Different scoped data')
  await assert.rejects(first.store.listLatest({ ...reader, ...otherScope }), /knowledge_store_scope_mismatch/)
  const before = await first.store.snapshot()
  for (const field of ['tenantId', 'workspaceId']) {
    await assert.rejects(first.store.transaction(({ state }) => { state.records.push(event(2, { [field]: 'foreign-scope' }).record) }), /knowledge_store_scope_mismatch/)
    assert.deepEqual(await first.store.snapshot(), before)
  }
  await assert.rejects(first.store.transaction(({ state }) => { state.checkpoints.push({ ...source, workspaceId: 'foreign-scope', highWatermark: 0 }) }), /knowledge_store_scope_mismatch/)
  assert.deepEqual(await first.store.snapshot(), before)
})

test('callback and validation failures do not commit any state', async t => {
  const fixture = open(pathFor(t))
  t.after(() => fixture.close())
  await applySyncPage(fixture.store, page())
  const before = await fixture.store.snapshot()
  await assert.rejects(fixture.store.transaction(({ state }) => { state.records.push(event(2).record); throw new Error('fixture_callback_failure') }), /fixture_callback_failure/)
  await assert.rejects(fixture.store.transaction(({ state }) => { state.records.push(state.records[0]) }), /duplicate_knowledge_snapshot_key/)
  assert.deepEqual(await fixture.store.snapshot(), before)
})

test('SQL failure after record/receipt writes rolls back the checkpoint and every related row', async t => {
  const filename = pathFor(t)
  let fail = false
  const fixture = open(filename, { beforeQuery: async sql => {
    if (fail && /^UPDATE knowledge_source_checkpoints/.test(sql)) throw new Error('fixture_checkpoint_failure')
  } })
  t.after(() => fixture.close())
  await applySyncPage(fixture.store, page())
  const before = await fixture.store.snapshot()
  fail = true
  await assert.rejects(applySyncPage(fixture.store, page([event(2)])), /fixture_checkpoint_failure/)
  fail = false
  assert.deepEqual(await fixture.store.snapshot(), before)
  assert.equal(fixture.db.prepare('SELECT count(*) AS count FROM knowledge_record_versions').get().count, 1)
  assert.equal(fixture.db.prepare('SELECT count(*) AS count FROM knowledge_event_receipts').get().count, 1)
})

test('a rejected commit attempt is classified uncertain even when this fixture rejected before application', async t => {
  const filename = pathFor(t)
  let fail = false
  let fixture = open(filename, { beforeCommit: async () => { if (fail) throw new Error('fixture_commit_rejected') } })
  await applySyncPage(fixture.store, page())
  const before = await fixture.store.snapshot()
  fail = true
  await assert.rejects(applySyncPage(fixture.store, page([event(2)])), error => error.code === 'knowledge_commit_outcome_unknown' && error.cause.message === 'fixture_commit_rejected')
  fixture.close()
  fixture = open(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await fixture.store.snapshot(), before)
})

test('lost commit acknowledgement requires re-observation and idempotent replay of the durable page', async t => {
  const filename = pathFor(t)
  let loseAcknowledgement = false
  let fixture = open(filename, { afterCommit: async () => { if (loseAcknowledgement) throw new Error('fixture_commit_ack_lost') } })
  await applySyncPage(fixture.store, page())
  loseAcknowledgement = true
  await assert.rejects(applySyncPage(fixture.store, page([event(2)])), error => error.code === 'knowledge_commit_outcome_unknown' && error.cause.message === 'fixture_commit_ack_lost')
  fixture.close()
  fixture = open(filename)
  t.after(() => fixture.close())
  assert.deepEqual(await getResumePosition(fixture.store, source, 0), { highWatermark: 2, fromPosition: 2 })
  assert.deepEqual(await applySyncPage(fixture.store, page([event(2)])), { applied: 0, duplicates: 1, stale: 0 })
  const observed = await fixture.store.snapshot()
  assert.equal(observed.records.length, 2)
  assert.equal(observed.receipts.length, 2)
  assert.equal(observed.checkpoints[0].highWatermark, 2)
})

test('durable event fingerprints and revision conflicts reject altered replays without cursor advance', async t => {
  const fixture = open(pathFor(t))
  t.after(() => fixture.close())
  await applySyncPage(fixture.store, page())
  const before = await fixture.store.snapshot()
  await assert.rejects(applySyncPage(fixture.store, page([event(1, { text: 'Altered existing event' })], { throughPosition: 2 })), /event_payload_conflict/)
  await assert.rejects(applySyncPage(fixture.store, page([{ ...event(1, { text: 'Conflicting same revision' }), eventId: 'new-event-id' }], { throughPosition: 2 })), /record_revision_conflict/)
  assert.deepEqual(await fixture.store.snapshot(), before)
})

test('reopened checkpoint manifests reject fingerprint changes and rewritten first-parent history', async t => {
  const filename = pathFor(t)
  let fixture = open(filename)
  await applySyncPage(fixture.store, page([event()], metadata))
  fixture.close()
  fixture = open(filename)
  t.after(() => fixture.close())
  const before = await fixture.store.snapshot()
  await assert.rejects(applySyncPage(fixture.store, page([], { ...metadata, sourceFingerprint: 'e'.repeat(64) })), /source_fingerprint_mismatch/)
  await assert.rejects(applySyncPage(fixture.store, page([], { ...metadata, sourceHistory: { headSha: commitB, commits: ['c'.repeat(40), commitB] } })), /source_history_rewritten/)
  assert.deepEqual(await fixture.store.snapshot(), before)
})

test('retry attempts and dead letters persist while successful retries delete only their queued state', async t => {
  const filename = pathFor(t)
  let fixture = open(filename)
  await applySyncPage(fixture.store, page())
  await enqueueRetry(fixture.store, { id: 'conflicting-retry', page: page([event(1, { text: 'Conflict' })]), now: 100, maxAttempts: 2, baseDelayMs: 10 })
  assert.deepEqual(await runDueRetries(fixture.store, { now: 100 }), { completed: 0, deferred: 1, deadLettered: 0 })
  fixture.close()
  fixture = open(filename)
  t.after(() => fixture.close())
  assert.equal((await fixture.store.snapshot()).retries[0].nextAttemptAt, 110)
  assert.deepEqual(await runDueRetries(fixture.store, { now: 110 }), { completed: 0, deferred: 0, deadLettered: 1 })
  await enqueueRetry(fixture.store, { id: 'successful-retry', page: page([event(2)]), now: 120 })
  assert.deepEqual(await runDueRetries(fixture.store, { now: 120 }), { completed: 1, deferred: 0, deadLettered: 0 })
  const state = await fixture.store.snapshot()
  assert.equal(state.retries.length, 1)
  assert.equal(state.retries[0].status, 'dead_letter')
  assert.equal(state.checkpoints[0].highWatermark, 2)
  assert.equal(state.records.length, 2)
})

test('invalid persisted key/JSON combinations and unavailable schema fail closed', async t => {
  const fixture = open(pathFor(t))
  const absent = open(pathFor(t), { schema: false })
  t.after(() => { fixture.close(); absent.close() })
  await assert.rejects(absent.store.snapshot(), /no such table/)
  await assert.rejects(absent.store.listLatest(reader), /no such table/)
  await applySyncPage(fixture.store, page())
  const row = fixture.db.prepare('SELECT record_json FROM knowledge_record_versions').get()
  const altered = { ...JSON.parse(row.record_json), revision: 7 }
  fixture.db.prepare('UPDATE knowledge_record_versions SET record_json = ?').run(JSON.stringify(altered))
  await assert.rejects(fixture.store.snapshot(), /knowledge_store_row_invalid/)
  await assert.rejects(fixture.store.listLatest(reader), /knowledge_store_row_invalid/)
})

test('migration keeps knowledge identifiers binary and all atomic state tables on InnoDB', () => {
  const sql = readFileSync(resolve(root, 'packages/database/migrations/0009_knowledge.sql'), 'utf8')
  for (const table of ['knowledge_store_state', 'knowledge_record_versions', 'knowledge_event_receipts', 'knowledge_source_checkpoints', 'knowledge_retry_jobs', 'knowledge_delivery_jobs']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\) ENGINE=InnoDB;`))
  }
  assert.doesNotMatch(sql, /\b(?:DROP|TRUNCATE|DELETE|ALTER)\b/i)
  assert.equal((sql.match(/tenant_id VARBINARY\(200\)/g) || []).length, 6)
  assert.equal((sql.match(/workspace_id VARBINARY\(200\)/g) || []).length, 6)
})
