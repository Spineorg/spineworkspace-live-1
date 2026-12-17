import { useEffect, useState, lazy, Suspense } from 'react'
import { CheckCircle2, X } from 'lucide-react'
import './App.css'
import './workbench/index.css'
import { FlowContext, type Connection, type Execution, type FlowContextValue, type GovernedProposalInput, type Proposal, type ServiceRead, type WorkspaceScope } from './flow/context'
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
import { MarketplacePage } from './flow/MarketplacePage'
import { BillingPage } from './flow/BillingPage'
import { MappingStudioPage } from './flow/MappingStudioPage'
import { ArchitectureDecisionsPage } from './flow/ArchitectureDecisionsPage'
import { EnvironmentConfigurationPage } from './flow/EnvironmentConfigurationPage'
import { WorkDashboardPage } from './work-dashboard/WorkDashboardPage'
import { ProfileToolkitPage } from './flow/ProfileToolkitPage'
import { AdminOverviewPage } from './admin/AdminOverviewPage'
import { approveExecution, executionReadError, fetchConnections, fetchExecutions, fetchProposals, prepareProposal, rejectExecution, verifyExecution } from './flow/execution'

const WorkbenchAppLazy = lazy(() => import('./workbench/WorkbenchApp'))
const ServiceManagementLazy = lazy(() => import('./service-management/PlatformServiceManagement'))
const CustomerZeroWorkspaceLazy = lazy(() => import('./workbench/CustomerZeroWorkspace'))

function routeFromHash() {
  if (window.location.hash.startsWith('#/onboarding')) return 'onboarding'
  if (window.location.hash.startsWith('#/login')) return 'login'
  if (window.location.hash.startsWith('#/accept-invite')) return 'accept-invite'
  if (window.location.hash.startsWith('#/welcome')) return 'welcome'
  if (window.location.hash.startsWith('#/platform/module-index')) return 'module-index'
  if (window.location.hash.startsWith('#/platform/workspace-handoff')) return 'workspace-handoff'
  if (window.location.hash.startsWith('#/workbench')) return 'workbench'
  if (window.location.hash.startsWith('#/customer-zero')) return 'customer-zero'
  const match = window.location.hash.match(/^#\/platform\/([^/?]+)/)
  if (match && moduleRegistry.some(item => item.id === match[1])) return match[1]
  return 'welcome'
}
export default function App() {
  const [routeId, setRouteId] = useState(routeFromHash)
  const [toast, setToast] = useState('')
  const [scope, setScope] = useState<WorkspaceScope | null>(null)
  const [profile, setProfile] = useState<RuntimeProfile>('development')
  const [gatewayObservation, setGatewayObservation] = useState<GatewayObservation | null>(null)
  const [connections, setConnections] = useState<Connection[]>([])
  const [selectedConnectionId, setSelectedConnectionId] = useState('')
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [executions, setExecutions] = useState<Execution[]>([])
  const [selectedProposalId, setSelectedProposalId] = useState('')
  const [connectionRead, setConnectionRead] = useState<ServiceRead>({ state: 'loading' })
  const [connectionEvidence, setConnectionEvidence] = useState<FlowContextValue['connectionEvidence']>(null)
  const [proposalRead, setProposalRead] = useState<ServiceRead>({ state: 'loading' })
  const [receiptRead, setReceiptRead] = useState<ServiceRead>({ state: 'loading' })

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
  useEffect(() => {
    let active = true
    const load = <T,>(request: Promise<T>, save: (data: T) => void, setRead: (value: ServiceRead) => void) => {
      void request.then(data => {
        if (!active) return
        save(data)
        setRead({ state: 'ready', fetchedAt: new Date().toISOString() })
      }, error => {
        if (active) setRead(executionReadError(error))
      })
    }
    load(fetchConnections(), result => {
      setConnections(result.bindings)
      setScope(result.scope ?? null)
      setConnectionEvidence(result.evidence)
    }, setConnectionRead)
    load(fetchProposals(), setProposals, setProposalRead)
    load(fetchExecutions(), setExecutions, setReceiptRead)
    return () => { active = false }
  }, [])

  const createProposal = async (input: GovernedProposalInput) => {
    const operation = input.operation ?? (input.capability === 'connector.connection.suspend' ? 'connector.binding.suspend' : null)
    if (!operation) {
      notify(`No governed MCP operation is registered for ${input.capability || 'this action'}. No proposal was created.`)
      return
    }
    const expectedState = input.expectedState ?? (operation === 'connector.binding.suspend' ? { state: 'suspended' } : null)
    if (!expectedState) {
      notify('Expected provider state is required before freezing the proposal. No action was proposed.')
      return
    }
    const bindingId = input.bindingId || selectedConnectionId
    if (!bindingId || !connections.some(connection => connection.id === bindingId)) {
      notify('Select a connection returned by the binding registry before proposing a change.')
      return
    }
    try {
      const proposal = await prepareProposal({
        bindingId,
        operation,
        payload: { intent: input.title, summary: input.summary, risk: input.risk },
        expectedState,
        intent: input.title,
      })
      setProposals(current => [proposal, ...current.filter(item => item.id !== proposal.id)])
      setSelectedProposalId(proposal.id)
      notify('Governed proposal frozen · approval required, no action dispatched')
      navigate('approvals')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Proposal creation failed')
    }
  }
  const approveProposal = async (id: string, reason: string) => {
    const proposal = proposals.find(item => item.id === id)
    if (!proposal || proposal.status !== 'Pending' || !reason.trim()) return
    try {
      const execution = await approveExecution(id, reason.trim())
      setProposals(current => current.map(item => item.id === id ? { ...item, status: 'Approved', reason: reason.trim() } : item))
      setExecutions(current => [execution, ...current.filter(item => item.planHash !== execution.planHash)])
      notify(execution.match)
      navigate('executions')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Approval or execution failed')
    }
  }
  const rejectProposal = async (id: string, reason: string) => {
    if (!reason.trim()) return
    try {
      await rejectExecution(id, reason.trim())
      setProposals(current => current.map(item => item.id === id ? { ...item, status: 'Rejected', reason: reason.trim() } : item))
      notify('Proposal rejected with audit reason · no execution created')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Proposal rejection failed')
    }
  }
  const advanceExecution = async (planHash: string) => {
    try {
      const execution = await verifyExecution(planHash)
      setExecutions(current => current.map(item => item.planHash === planHash ? execution : item))
      notify(execution.match)
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Independent readback failed')
    }
  }

  const contextValue: FlowContextValue = { routeId, navigate, notify, scope, connectionRead, connectionEvidence, proposalRead, receiptRead, profile, setProfile, gatewayObservation, setGatewayObservation, connections, setConnections, selectedConnectionId, setSelectedConnectionId, proposals, setProposals, executions, setExecutions, selectedProposalId, setSelectedProposalId, createProposal, approveProposal, rejectProposal, advanceExecution }
  const page = (() => {
    switch (routeId) {
      case 'overview':
      case 'readiness': return <HomePage />
      case 'connectors': return <ConnectorsPage />
      case 'mcp-marketplace': return <MarketplacePage />
      case 'integrations': return <IntegrationsPage />
      case 'activation': return <ActivationPage />
      case 'bindings': return <BindingsPage />
      case 'hosts': return <HostsPage />
      case 'memory': return <MemoryPage />
      case 'fabric': return <ProfileToolkitPage />
      case 'bundles': return <BundlesPage />
      case 'twin': return <TwinPage />
      case 'approvals': return <ApprovalsPage />
      case 'executions': return <ExecutionsPage />
      case 'audit': return <AuditPage />
      case 'observability': return <ObservabilityPage />
      case 'services': return <Suspense fallback={<div className="flow-page">Loading Service Management…</div>}><ServiceManagementLazy /></Suspense>
      case 'admin-overview': return <AdminOverviewPage />
      case 'architecture-decisions': return <ArchitectureDecisionsPage />
      case 'environment': return <EnvironmentConfigurationPage />
      case 'access': return <AccessPage />
      case 'apps': return <AppsPage />
      case 'sdk-manager': return <SdkManagerPage />
      case 'metadata-discovery': return <MappingStudioPage initialTab="contracts" />
      case 'schema-builder': return <MappingStudioPage initialTab="schema" />
      case 'relationship-builder': return <MappingStudioPage initialTab="relationships" />
      case 'auto-mapper': return <MappingStudioPage initialTab="auto" />
      case 'kpi-catalog': return <MappingStudioPage initialTab="catalog" />
      case 'kpi-mapper': return <MappingStudioPage initialTab="kpi" />
      case 'goal-mapper': return <MappingStudioPage initialTab="goals" />
      case 'loop-mapper': return <MappingStudioPage initialTab="loop" />
      case 'schema-registry': return <SchemaRegistryPage />
      case 'entity360': return <Entity360Page />
      case 'documentation': return <DocumentationPage />
      case 'billing': return <BillingPage />
      case 'module-index': return <ModuleIndexPage />
      case 'onboarding': return <OnboardingPage />
      case 'welcome': return <WelcomePage />
      case 'login': return <OneAuthPage />
      case 'accept-invite': return <InvitationPage />
      case 'workspace-handoff': return <WorkspaceHandoffPage />
      case 'workbench': return <Suspense fallback={<div className="flow-page">Loading Human Workbench…</div>}><WorkbenchAppLazy /></Suspense>
      case 'customer-zero': return <Suspense fallback={<div className="flow-page">Loading Customer Zero…</div>}><CustomerZeroWorkspaceLazy /></Suspense>
      case 'work-dashboard': return <WorkDashboardPage />
      default: return <GenericModulePage routeId={routeId} />
    }
  })()

  return <FlowContext.Provider value={contextValue}>
    {['onboarding', 'welcome', 'login', 'accept-invite'].includes(routeId) ? page : <FlowShell>{page}</FlowShell>}
    {toast && <div className="flow-toast" role="status"><CheckCircle2 size={17} /><span>{toast}</span><button onClick={() => setToast('')} aria-label="Dismiss notification"><X size={15} /></button></div>}
  </FlowContext.Provider>
}
