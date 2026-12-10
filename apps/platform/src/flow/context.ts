import { createContext, useContext, type Dispatch, type SetStateAction } from 'react'
import type { GatewayObservation, RuntimeProfile } from '../../contracts/platform'

export type Connection = { id: string; name: string; provider: string; scope: string; custody: string; readback: string; health: string }
export type Proposal = { id: string; title: string; capability: string; planHash: string; correlation: string; status: 'Pending' | 'Approved' | 'Rejected'; reason: string; risk: 'High' | 'Medium' | 'Standard'; summary: string }
export type Execution = { id: string; planHash: string; provider: string; stage: 'Executing' | 'Verifying Readback' | 'Reconciled' | 'Readback Failed' | 'Execution Failed'; match: string; version: string }
export type WorkspaceScope = { organization: string; workspace: string; environment: string }
export type GovernedProposalInput = Pick<Proposal, 'title' | 'capability' | 'risk' | 'summary'> & {
  bindingId?: string
  operation?: 'connector.binding.suspend' | 'account.health.update'
  expectedState?: Record<string, unknown>
}

export type FlowContextValue = {
  routeId: string
  navigate: (routeId: string) => void
  notify: (message: string) => void
  scope: WorkspaceScope
  setScope: Dispatch<SetStateAction<WorkspaceScope>>
  profile: RuntimeProfile
  setProfile: Dispatch<SetStateAction<RuntimeProfile>>
  gatewayObservation: GatewayObservation | null
  setGatewayObservation: Dispatch<SetStateAction<GatewayObservation | null>>
  connections: Connection[]
  setConnections: Dispatch<SetStateAction<Connection[]>>
  selectedConnectionId: string
  setSelectedConnectionId: Dispatch<SetStateAction<string>>
  activationStep: number
  setActivationStep: Dispatch<SetStateAction<number>>
  proposals: Proposal[]
  setProposals: Dispatch<SetStateAction<Proposal[]>>
  executions: Execution[]
  setExecutions: Dispatch<SetStateAction<Execution[]>>
  selectedProposalId: string
  setSelectedProposalId: Dispatch<SetStateAction<string>>
  createProposal: (input: GovernedProposalInput) => Promise<void>
  approveProposal: (id: string, reason: string) => Promise<void>
  rejectProposal: (id: string, reason: string) => Promise<void>
  advanceExecution: (id: string) => Promise<void>
}
export const FlowContext = createContext<FlowContextValue | null>(null)
export function useFlow() {
  const value = useContext(FlowContext)
  if (!value) throw new Error('Flow context unavailable')
  return value
}
