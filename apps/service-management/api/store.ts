import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { GovernedActionPlan, GovernedExecutionReceipt, SyncJournalEvent, TenantConnectorBinding } from '../contracts/governed-execution'
import type { ModelDelegationRecord } from '../contracts/model-delegation'

type StoreData = {
  bindings: Record<string, TenantConnectorBinding>
  plans: Record<string, GovernedActionPlan>
  receipts: Record<string, GovernedExecutionReceipt>
  sync: SyncJournalEvent[]
  delegations: Record<string, ModelDelegationRecord>
}

const emptyData = (): StoreData => ({ bindings: {}, plans: {}, receipts: {}, sync: [], delegations: {} })
let singleton: LocalEvidenceStore | null = null

class LocalEvidenceStore {
  private data: StoreData
  private readonly path: string

  constructor(path: string) {
    this.path = path
    if (path === ':memory:') {
      this.data = emptyData()
      return
    }
    try {
      this.data = existsSync(path) ? { ...emptyData(), ...JSON.parse(readFileSync(path, 'utf8')) as StoreData } : emptyData()
    } catch {
      this.data = emptyData()
    }
  }

  private persist() {
    if (this.path === ':memory:') return
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path, JSON.stringify(this.data, null, 2))
  }

  async getBinding(tenantId: string, workspaceId: string, id: string) {
    const binding = this.data.bindings[id]
    return binding && binding.tenantId === tenantId && binding.workspaceId === workspaceId ? structuredClone(binding) : null
  }
  async putBinding(binding: TenantConnectorBinding) {
    this.data.bindings[binding.id] = structuredClone(binding)
    this.persist()
    return structuredClone(binding)
  }
  async listBindings(tenantId: string, workspaceId: string) {
    return Object.values(this.data.bindings).filter(binding => binding.tenantId === tenantId && binding.workspaceId === workspaceId).map(binding => structuredClone(binding))
  }
  async getPlan(planHash: string) { return this.data.plans[planHash] ? structuredClone(this.data.plans[planHash]) : null }
  async putPlan(plan: GovernedActionPlan) {
    this.data.plans[plan.planHash] = structuredClone(plan)
    this.persist()
    return structuredClone(plan)
  }
  async listPlans(tenantId: string, workspaceId: string) {
    return Object.values(this.data.plans).filter(plan => plan.tenantId === tenantId && plan.workspaceId === workspaceId).sort((left, right) => right.createdAt.localeCompare(left.createdAt)).map(plan => structuredClone(plan))
  }
  async getReceipt(planHash: string) { return this.data.receipts[planHash] ? structuredClone(this.data.receipts[planHash]) : null }
  async putReceipt(receipt: GovernedExecutionReceipt) {
    this.data.receipts[receipt.planHash] = structuredClone(receipt)
    this.persist()
    return structuredClone(receipt)
  }
  async markApproved(planHash: string, approvedBy: string, auditReason: string) {
    const plan = this.data.plans[planHash]
    if (!plan) throw new Error('plan_not_found')
    plan.approvedBy = approvedBy
    plan.auditReason = auditReason
    plan.state = 'approved'
    plan.updatedAt = new Date().toISOString()
    this.persist()
  }
  async markRejected(planHash: string, approvedBy: string, auditReason: string) {
    const plan = this.data.plans[planHash]
    if (!plan) throw new Error('plan_not_found')
    plan.approvedBy = approvedBy
    plan.auditReason = auditReason
    plan.state = 'rejected'
    plan.updatedAt = new Date().toISOString()
    this.persist()
  }
  async appendSync(event: Omit<SyncJournalEvent, 'id' | 'createdAt'>) {
    const inserted: SyncJournalEvent = { ...event, id: `sync_${crypto.randomUUID()}`, createdAt: new Date().toISOString() }
    this.data.sync.push(inserted)
    this.persist()
    return inserted
  }
  async listSync(tenantId: string, workspaceId: string) {
    return this.data.sync.filter(event => event.tenantId === tenantId && event.workspaceId === workspaceId).map(event => structuredClone(event))
  }

  async put(record: ModelDelegationRecord) {
    this.data.delegations[record.id] = structuredClone(record)
    this.persist()
    return structuredClone(record)
  }
  async get(tenantId: string, workspaceId: string, id: string) {
    const record = this.data.delegations[id]
    return record && record.tenantId === tenantId && record.workspaceId === workspaceId ? structuredClone(record) : null
  }
  async list(tenantId: string, workspaceId: string, limit = 30) {
    return Object.values(this.data.delegations)
      .filter(record => record.tenantId === tenantId && record.workspaceId === workspaceId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)
      .map(record => structuredClone(record))
  }
}

export function createGovernedExecutionStore() {
  if (!singleton) singleton = new LocalEvidenceStore(process.env.SERVICE_MANAGEMENT_STORE || '/tmp/spine-service-management.json')
  return singleton
}

export function createModelDelegationStore() { return createGovernedExecutionStore() }
export function resetServiceManagementPreview() {
  singleton = null
}
