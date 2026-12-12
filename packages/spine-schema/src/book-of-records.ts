/**
 * Book of Records canonical contract.
 *
 * Books are revisioned projections of decisions, evidence, commitments and
 * documents. AI output and host observations remain pending governed review;
 * this schema does not authorize direct canonical writes.
 */

import type { WorkbenchDefinition } from './workbenches.js'

export const BOOK_OF_RECORDS_SCHEMA_VERSION = 'spine-book-of-records.v1' as const

export type BookRecordKind = 'decision' | 'evidence' | 'commitment' | 'document'
export type BookRecordScope = 'Organization' | 'Workspace' | 'User'

export interface BookRecord {
  id: string
  kind: BookRecordKind
  tenantId: string
  workspaceId: string
  scope: BookRecordScope
  revision: number
  planHash: string
  state: string
  body: string | null
  source: {
    eventId: string
    providerId: string
    connectionId: string
    sourceRevision: string | null
    evidenceRefs: string[]
    host: string | null
  }
}

export const BOOK_OF_RECORDS_SCHEMA = {
  version: BOOK_OF_RECORDS_SCHEMA_VERSION,
  entities: {
    decision: { requiredFields: ['id', 'scope', 'revision', 'planHash', 'state', 'source'], canonicalWrite: 'governed_only' },
    evidence: { requiredFields: ['id', 'scope', 'revision', 'planHash', 'source'], canonicalWrite: 'not_permitted' },
    commitment: { requiredFields: ['id', 'scope', 'revision', 'planHash', 'state', 'source'], canonicalWrite: 'governed_only' },
    document: { requiredFields: ['id', 'scope', 'revision', 'planHash', 'source'], canonicalWrite: 'governed_only' },
  },
  capabilities: [
    { id: 'book.read', execution: 'read_only' },
    { id: 'book.propose', execution: 'approval_required' },
  ],
} as const

export function isBookRecord(value: unknown): value is BookRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Partial<BookRecord>
  return typeof record.id === 'string'
    && ['decision', 'evidence', 'commitment', 'document'].includes(record.kind ?? '')
    && typeof record.tenantId === 'string' && record.tenantId.length > 0
    && typeof record.workspaceId === 'string' && record.workspaceId.length > 0
    && ['Organization', 'Workspace', 'User'].includes(record.scope ?? '')
    && Number.isInteger(record.revision) && (record.revision ?? 0) > 0
    && typeof record.planHash === 'string' && /^sha256:[a-f0-9]{64}$/.test(record.planHash)
    && typeof record.state === 'string'
    && (record.body === null || typeof record.body === 'string')
    && Boolean(record.source && typeof record.source.eventId === 'string'
      && typeof record.source.providerId === 'string'
      && typeof record.source.connectionId === 'string'
      && Array.isArray(record.source.evidenceRefs)
      && record.source.evidenceRefs.every(ref => typeof ref === 'string'))
}

export const BOOK_OF_RECORDS_WORKBENCH: WorkbenchDefinition = {
  workbench: 'book-of-records',
  entities: ['Decision', 'Evidence', 'Commitment', 'Document'],
  capabilities: [{ id: 'book.read' }, { id: 'book.propose' }],
  continuity: { conversations: true },
  widgets: [{ id: 'decisions' }, { id: 'commitments' }, { id: 'lineage' }],
}
