import { describe, expect, it } from 'vitest'
import { BOOK_OF_RECORDS_WORKBENCH, isBookRecord, type BookRecord } from './book-of-records'
import { WORKBENCH_DEFINITIONS } from './workbenches'

const record: BookRecord = {
  id: 'book_evt_test',
  kind: 'evidence',
  tenantId: 'tenant-test',
  workspaceId: 'workspace-test',
  scope: 'User',
  revision: 1,
  planHash: `sha256:${'a'.repeat(64)}`,
  state: 'pending_governed_review',
  body: 'Synthetic evidence only',
  source: {
    eventId: 'evt_test',
    providerId: 'github',
    connectionId: 'kimi:github',
    sourceRevision: 'source-revision-1',
    evidenceRefs: ['fixture://book-of-records'],
    host: 'kimi',
  },
}

describe('Book of Records canonical contract', () => {
  it('validates a scoped revisioned book without granting canonical write authority', () => {
    expect(isBookRecord(record)).toBe(true)
    expect(BOOK_OF_RECORDS_WORKBENCH.capabilities.map(item => item.id)).toEqual(['book.read', 'book.propose'])
    expect(WORKBENCH_DEFINITIONS).toContainEqual(BOOK_OF_RECORDS_WORKBENCH)
  })

  it('rejects missing provenance and invalid revision hashes', () => {
    expect(isBookRecord({ ...record, planHash: 'sha256:invalid' })).toBe(false)
    expect(isBookRecord({ ...record, source: { ...record.source, evidenceRefs: 'not-an-array' } })).toBe(false)
    expect(isBookRecord({ ...record, revision: 0 })).toBe(false)
  })
})
