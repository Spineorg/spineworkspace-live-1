import { useEffect, useState } from 'react'
import { CheckCircle2, X } from 'lucide-react'
import './App.css'
import { FlowContext, type Connection, type Execution, type Proposal, type WorkspaceScope } from './flow/context'
import type { GatewayObservation, RuntimeProfile } from '../contracts/platform'
import { moduleRegistry } from './flow/data'
import { FlowShell, ModuleIndexPage } from './flow/shell'
import { ActivationPage, BindingsPage, ConnectorsPage, HomePage, HostsPage, IntegrationsPage } from './flow/ConnectPages'
import { BundlesPage, MemoryPage, TwinPage } from './flow/ContextPages'
import { ApprovalsPage, AuditPage, ExecutionsPage, ObservabilityPage } from './flow/GovernPages'
import { AccessPage, AppsPage, GenericModulePage } from './flow/OperatePages'
import { OnboardingPage } from './flow/OnboardingPage'
import { InvitationPage, OneAuthPage, WelcomePage, WorkspaceHandoffPage } from './flow/EntryPages'
import { SdkManagerPage } from './flow/SdkManagerPage'
import { SchemaRegistryPage } from './flow/SchemaRegistryPage'
import { Entity360Page } from './flow/Entity360Page'
import { DocumentationPage } from './flow/DocumentationPage'

const initialConnections: Connection[] = [
  { id: 'conn_sf_prod_01', name: 'Salesforce · Revenue', provider: 'Salesforce', scope: 'Organization', custody: 'Spine Broker', readback: 'Verified', health: 'Observed' },
  { id: 'conn_hs_prod_02', name: 'HubSpot · GTM', provider: 'HubSpot', scope: 'Workspace', custody: 'Spine Broker', readback: 'Awaiting readback', health: 'Partial' },
  { id: 'conn_slack_user_04', name: 'Slack · Nirmal', provider: 'Slack', scope: 'User', custody: 'AI Host', readback: 'Discovered, not granted', health: 'Required' },
  { id: 'conn_notion_prod_01', name: 'Notion · Company KB', provider: 'Notion', scope: 'Organization', custody: 'Spine Broker', readback: 'Verified', health: 'Observed' },
]
const initialProposals: Proposal[] = [
  { id: 'prop-184', title: 'Suspend stale HubSpot webhook binding', capability: 'connector.binding.suspend', planHash: '8f3a…91c2', correlation: 'corr_8f2a_184', status: 'Pending', reason: '', risk: 'High', summary: 'Disable one inactive production webhook binding after sample evidence confirmed no deliveries for 14 days.' },
  { id: 'prop-183', title: 'Promote staging configuration to production', capability: 'configuration.promote', planHash: 'a71c…42bd', correlation: 'corr_a71c_183', status: 'Pending', reason: '', risk: 'Medium', summary: 'Apply two reviewed configuration changes with a frozen sample plan and verified rollback target.' },
  { id: 'prop-179', title: 'Publish Q3 renewal synthesis', capability: 'knowledge.note.publish', planHash: '5bc0…113e', correlation: 'corr_5bc0_179', status: 'Approved', reason: 'Reviewed sources and audience.', risk: 'Standard', summary: 'Publish the approved synthesis to the shared renewal collection.' },
]
const initialExecutions: Execution[] = [
  { id: 'exe_0179', planHash: '5bc0…113e', provider: 'Spine Fabric', stage: 'Reconciled', match: 'Receipt and readback match', version: 'spine.note.v14' },
  { id: 'exe_0176', planHash: '0a42…d918', provider: 'Salesforce', stage: 'Verifying Readback', match: 'Independent readback pending', version: 'Not incremented' },
]
function routeFromHash() {
  if (window.location.hash.startsWith('#/onboarding')) return 'onboarding'
  if (window.location.hash.startsWith('#/login')) return 'login'
  if (window.location.hash.startsWith('#/accept-invite')) return 'accept-invite'
  if (window.location.hash.startsWith('#/welcome')) return 'welcome'
  if (window.location.hash.startsWith('#/platform/module-index')) return 'module-index'
  if (window.location.hash.startsWith('#/platform/workspace-handoff')) return 'workspace-handoff'
  const match = window.location.hash.match(/^#\/platform\/([^/?]+)/)
  if (match && moduleRegistry.some(item => item.id === match[1])) return match[1]
  return 'welcome'
}
function readStored<T>(key: string, fallback: T): T {
  try { const value = localStorage.getItem(key); return value ? JSON.parse(value) as T : fallback } catch { return fallback }
}

export default function App() {
  const [routeId, setRouteId] = useState(routeFromHash)
  const [toast, setToast] = useState('')
  const [scope, setScope] = useState<WorkspaceScope>({ organization: 'Acme', workspace: 'Revenue', environment: 'Production' })
  const [profile, setProfile] = useState<RuntimeProfile>('development')
  const [gatewayObservation, setGatewayObservation] = useState<GatewayObservation | null>(null)
  const [connections, setConnections] = useState<Connection[]>(() => readStored('spine-flow-connections', initialConnections))
  const [selectedConnectionId, setSelectedConnectionId] = useState(initialConnections[0].id)
  const [activationStep, setActivationStep] = useState(() => readStored('spine-flow-activation', 2))
  const [proposals, setProposals] = useState<Proposal[]>(() => readStored('spine-flow-proposals', initialProposals))
  const [executions, setExecutions] = useState<Execution[]>(() => readStored('spine-flow-executions', initialExecutions))
  const [selectedProposalId, setSelectedProposalId] = useState(initialProposals[0].id)

  const notify = (message: string) => { setToast(message); window.setTimeout(() => setToast(''), 3400) }
  const navigate = (id: string) => {
    const paths: Record<string, string> = { onboarding: '/onboarding', login: '/login', welcome: '/welcome', 'accept-invite': '/accept-invite' }
    window.location.hash = paths[id] || `/platform/${id}`
    setRouteId(id)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  useEffect(() => {
    const onHash = () => { setRouteId(routeFromHash()); window.scrollTo({ top: 0, behavior: 'instant' }) }
    window.addEventListener('hashchange', onHash)
    if (!window.location.hash) window.history.replaceState(null, '', '#/welcome')
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => { localStorage.setItem('spine-flow-connections', JSON.stringify(connections)) }, [connections])
  useEffect(() => { localStorage.setItem('spine-flow-activation', JSON.stringify(activationStep)) }, [activationStep])
  useEffect(() => { localStorage.setItem('spine-flow-proposals', JSON.stringify(proposals)) }, [proposals])
  useEffect(() => { localStorage.setItem('spine-flow-executions', JSON.stringify(executions)) }, [executions])

  const createProposal = (input: Pick<Proposal, 'title' | 'capability' | 'risk' | 'summary'>) => {
    const stamp = Date.now()
    const proposal: Proposal = { id: `prop-local-${stamp}`, title: input.title, capability: input.capability, planHash: `${stamp.toString(16).slice(-4)}…preview`, correlation: `corr_local_${stamp}`, status: 'Pending', reason: '', risk: input.risk, summary: input.summary }
    setProposals(current => [proposal, ...current])
    setSelectedProposalId(proposal.id)
    notify('Frozen sample proposal created · no action dispatched')
    navigate('approvals')
  }
  const approveProposal = (id: string, reason: string) => {
    const proposal = proposals.find(item => item.id === id)
    if (!proposal || proposal.status !== 'Pending' || !reason.trim()) return
    setProposals(current => current.map(item => item.id === id ? { ...item, status: 'Approved', reason: reason.trim() } : item))
    const execution: Execution = { id: `exe_${id.replace(/\D/g, '').slice(-4) || 'local'}`, planHash: proposal.planHash, provider: proposal.capability.startsWith('memory') || proposal.capability.startsWith('knowledge') ? 'Spine Fabric' : 'Governed Provider', stage: 'Executing', match: 'Independent readback pending', version: 'Not incremented' }
    setExecutions(current => current.some(item => item.planHash === execution.planHash) ? current : [execution, ...current])
    notify('Approval bound to frozen planHash · sample dispatch receipt opened')
    navigate('executions')
  }
  const rejectProposal = (id: string, reason: string) => {
    if (!reason.trim()) return
    setProposals(current => current.map(item => item.id === id ? { ...item, status: 'Rejected', reason: reason.trim() } : item))
    notify('Proposal rejected with audit reason · no execution created')
  }
  const advanceExecution = (id: string) => {
    setExecutions(current => current.map(item => item.id === id ? item.stage === 'Executing' ? { ...item, stage: 'Verifying Readback', match: 'Independent readback pending' } : item.stage === 'Verifying Readback' ? { ...item, stage: 'Reconciled', match: 'Sample receipt and readback match', version: 'spine.binding.v15' } : item : item))
    notify('Sample verification advanced · execution and readback remain separate evidence')
  }

  const contextValue = { routeId, navigate, notify, scope, setScope, profile, setProfile, gatewayObservation, setGatewayObservation, connections, setConnections, selectedConnectionId, setSelectedConnectionId, activationStep, setActivationStep, proposals, setProposals, executions, setExecutions, selectedProposalId, setSelectedProposalId, createProposal, approveProposal, rejectProposal, advanceExecution }
  const page = (() => {
    switch (routeId) {
      case 'overview':
      case 'readiness': return <HomePage />
      case 'connectors': return <ConnectorsPage />
      case 'integrations': return <IntegrationsPage />
      case 'activation': return <ActivationPage />
      case 'bindings': return <BindingsPage />
      case 'hosts': return <HostsPage />
      case 'memory': return <MemoryPage />
      case 'bundles': return <BundlesPage />
      case 'twin': return <TwinPage />
      case 'approvals': return <ApprovalsPage />
      case 'executions': return <ExecutionsPage />
      case 'audit': return <AuditPage />
      case 'observability': return <ObservabilityPage />
      case 'access': return <AccessPage />
      case 'apps': return <AppsPage />
      case 'sdk-manager': return <SdkManagerPage />
      case 'schema-registry': return <SchemaRegistryPage />
      case 'entity360': return <Entity360Page />
      case 'documentation': return <DocumentationPage />
      case 'module-index': return <ModuleIndexPage />
      case 'onboarding': return <OnboardingPage />
      case 'welcome': return <WelcomePage />
      case 'login': return <OneAuthPage />
      case 'accept-invite': return <InvitationPage />
      case 'workspace-handoff': return <WorkspaceHandoffPage />
      default: return <GenericModulePage routeId={routeId} />
    }
  })()

  return <FlowContext.Provider value={contextValue}>
    {['onboarding', 'welcome', 'login', 'accept-invite'].includes(routeId) ? page : <FlowShell>{page}</FlowShell>}
    {toast && <div className="flow-toast" role="status"><CheckCircle2 size={17} /><span>{toast}</span><button onClick={() => setToast('')} aria-label="Dismiss notification"><X size={15} /></button></div>}
  </FlowContext.Provider>
}
