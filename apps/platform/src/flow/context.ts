import { createContext, useContext, type Dispatch, type SetStateAction } from 'react'
import type { GatewayObservation, RuntimeProfile } from '../../contracts/platform'
import type { GovernedActionPlan, GovernedExecutionReceipt, TenantConnectorBinding } from '../../../../contracts/governed-execution'

export type Connection = { id: string; name: string; provider: string; scope: string; custody: string; readback: string; health: string; tenantId: string; workspaceId: string; transport: TenantConnectorBinding['transport'] }
export type Proposal = { id: string; title: string; capability: string; operation: GovernedActionPlan['operation']; planHash: string; correlation: string; status: 'Pending' | 'Approved' | 'Rejected'; reason: string; risk: 'High' | 'Medium' | 'Standard'; summary: string }
export type Execution = Pick<GovernedExecutionReceipt, 'id' | 'planHash' | 'provider' | 'evidence' | 'updatedAt'> & {
  stage: 'Proposal' | 'Approved' | 'Rejected' | 'Executing' | 'Verifying Readback' | 'Reconciled' | 'Readback Failed' | 'Execution Failed'
  hasProviderReceipt: boolean
  hasIndependentReadback: boolean
  match: string
  version: string
}
export type WorkspaceScope = { tenantId: string; workspaceId: string }
export type ServiceRead =
  | { state: 'loading' }
  | { state: 'ready'; fetchedAt: string }
  | { state: 'configuration required' | 'sign-in required' | 'forbidden' | 'failed'; reason: string }
export type GovernedProposalInput = Pick<Proposal, 'title' | 'capability' | 'risk' | 'summary'> & {
  bindingId?: string
  operation?: 'connector.binding.suspend' | 'account.health.update'
  expectedState?: Record<string, unknown>
}

export type FlowContextValue = {
  routeId: string
  navigate: (routeId: string) => void
  notify: (message: string) => void
  scope: WorkspaceScope | null
  connectionRead: ServiceRead
  connectionEvidence: 'development_sample' | 'observed' | null
  proposalRead: ServiceRead
  receiptRead: ServiceRead
  profile: RuntimeProfile
  setProfile: Dispatch<SetStateAction<RuntimeProfile>>
  gatewayObservation: GatewayObservation | null
  setGatewayObservation: Dispatch<SetStateAction<GatewayObservation | null>>
  connections: Connection[]
  setConnections: Dispatch<SetStateAction<Connection[]>>
  selectedConnectionId: string
  setSelectedConnectionId: Dispatch<SetStateAction<string>>
  proposals: Proposal[]
  setProposals: Dispatch<SetStateAction<Proposal[]>>
  executions: Execution[]
  setExecutions: Dispatch<SetStateAction<Execution[]>>
  selectedProposalId: string
  setSelectedProposalId: Dispatch<SetStateAction<string>>
  createProposal: (input: GovernedProposalInput) => Promise<void>
  approveProposal: (id: string, reason: string) => Promise<void>
  rejectProposal: (id: string, reason: string) => Promise<void>
  advanceExecution: (planHash: string) => Promise<void>
}
export const FlowContext = createContext<FlowContextValue | null>(null)
export function useFlow() {
  const value = useContext(FlowContext)
  if (!value) throw new Error('Flow context unavailable')
  return value
}
