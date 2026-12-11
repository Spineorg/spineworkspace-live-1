import { randomUUID } from 'node:crypto'
import type { McpPrincipal } from './auth'

export type ReceiptState = 'invoked' | 'completed' | 'approval_required' | 'approved_not_executed' | 'failed' | 'cancelled'

export type InvocationReceipt = {
  receiptId: string
  uri: string
  correlationId: string
  tool: string
  tenantId: string
  workspaceId: string
  subjectType: McpPrincipal['subjectType']
  subjectId: string
  state: ReceiptState
  evidence: 'not_observed' | 'sample' | 'gateway_response'
  planHash: string | null
  dispatched: boolean
  executionState: 'not_requested' | 'not_permitted' | 'not_reported' | string
  readbackState: 'not_observed' | string
  startedAt: string
  completedAt: string | null
  error: string | null
}

const inScope = (receipt: InvocationReceipt, principal: McpPrincipal) =>
  receipt.tenantId === principal.tenantId &&
  receipt.workspaceId === principal.workspaceId &&
  receipt.subjectType === principal.subjectType &&
  receipt.subjectId === principal.subjectId

export class InvocationReceiptStore {
  private readonly receipts = new Map<string, InvocationReceipt>()

  constructor(private readonly limit = 500) {}

  start(tool: string, principal: McpPrincipal, correlationId: string, now = new Date()): InvocationReceipt {
    const receiptId = `rcpt_${randomUUID()}`
    const receipt: InvocationReceipt = {
      receiptId,
      uri: `spineworkspace://mcp/receipts/${receiptId}`,
      correlationId,
      tool,
      tenantId: principal.tenantId,
      workspaceId: principal.workspaceId,
      subjectType: principal.subjectType,
      subjectId: principal.subjectId,
      state: 'invoked',
      evidence: 'not_observed',
      planHash: null,
      dispatched: false,
      executionState: 'not_requested',
      readbackState: 'not_observed',
      startedAt: now.toISOString(),
      completedAt: null,
      error: null,
    }
    this.receipts.set(receiptId, receipt)
    while (this.receipts.size > this.limit) {
      const oldest = this.receipts.keys().next().value
      if (oldest) this.receipts.delete(oldest)
    }
    return structuredClone(receipt)
  }

  finish(receiptId: string, update: Partial<Pick<InvocationReceipt, 'state' | 'evidence' | 'planHash' | 'dispatched' | 'executionState' | 'readbackState' | 'error'>>, now = new Date()) {
    const current = this.receipts.get(receiptId)
    if (!current) throw new Error('Invocation receipt not found')
    const next = { ...current, ...update, completedAt: now.toISOString() }
    this.receipts.set(receiptId, next)
    return structuredClone(next)
  }

  get(receiptId: string, principal: McpPrincipal) {
    const receipt = this.receipts.get(receiptId)
    return receipt && inScope(receipt, principal) ? structuredClone(receipt) : null
  }

  getByUri(uri: string, principal: McpPrincipal) {
    const prefix = 'spineworkspace://mcp/receipts/'
    return uri.startsWith(prefix) ? this.get(uri.slice(prefix.length), principal) : null
  }

  findPlan(planHash: string, principal: McpPrincipal) {
    return [...this.receipts.values()].find(receipt => receipt.planHash === planHash && inScope(receipt, principal)) ?? null
  }

  list(principal: McpPrincipal) {
    return [...this.receipts.values()]
      .filter(receipt => inScope(receipt, principal))
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, 100)
      .map(receipt => structuredClone(receipt))
  }
}
