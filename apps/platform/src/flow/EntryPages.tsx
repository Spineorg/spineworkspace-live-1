import { useState } from 'react'
import { AppWindow, ArrowRight, Building2, Globe2, KeyRound, LockKeyhole, ShieldCheck, Sparkles, Users, Workflow } from 'lucide-react'
import { SignInButton, useAuth } from '@clerk/react'
import { trpc } from '../providers/trpc'
import { clerkEnabled } from '../providers/auth'
import { useFlow } from './context'
import { entryIntents, readOnboardingInput, saveEntryIntent } from './business'
import { domainViews, getWorkbenchProjection } from './workbench'
import { BrandLogo } from './BrandLogo'
import { Button, DefinitionList, Notice, Pill } from './ui'
import { Mark } from './ui'
import type { EntryIntent } from '../../contracts/platform'

export function WelcomePage() {
  const { navigate } = useFlow()
  return <div className="entry-page"><header className="entry-topbar"><Mark /><button onClick={() => navigate('overview')}>Returning to Platform<ArrowRight size={14} /></button></header><main className="entry-main"><div className="entry-hero"><span>One connected customer lifecycle</span><h1>Choose how you want to enter Spine.</h1><p>Platform establishes the organization’s intelligence, context, integrations, and governance. Workspace is one way to consume them. AI hosts and custom applications can use the same services.</p></div><div className="entry-journey-grid">{entryIntents.map((intent, index) => <button key={intent.id} onClick={() => { saveEntryIntent(intent.id); navigate('login') }}><span className="entry-index">0{index + 1}</span><div className="entry-icon">{index === 0 ? <Workflow size={21} /> : index === 1 ? <AppWindow size={21} /> : index === 2 ? <Sparkles size={21} /> : <Users size={21} />}</div><h2>{intent.title}</h2><strong>{intent.audience}</strong><p>{intent.description}</p><small>{intent.destination}</small><ArrowRight size={16} /></button>)}</div><div className="entry-convergence"><div><LockKeyhole size={17} /><span><strong>One Auth</strong>One identity across Platform, Workspace, Marketplace, and MCP.</span></div><div><Globe2 size={17} /><span><strong>One governed Platform</strong>Shared context, capabilities, and execution boundaries.</span></div><div><AppWindow size={17} /><span><strong>Multiple consumption experiences</strong>Use Platform independently, Workspace, an AI host, or your own UI.</span></div></div></main></div>
}

function AuthFrame({ children, intent }: { children: React.ReactNode; intent: EntryIntent }) {
  const current = entryIntents.find(item => item.id === intent) || entryIntents[0]
  return <div className="auth-page"><aside className="auth-brand"><Mark /><div><span>Central One Auth</span><h1>Context you own.<br />AI you rent.<br />Approval in between.</h1><p>One identity, one governed Platform, multiple consumption experiences.</p></div><div className="auth-trust"><div><ShieldCheck size={16} /><span>Origin and return intent preserved</span></div><div><LockKeyhole size={16} /><span>No separate Platform, Workspace, or MCP accounts</span></div><div><KeyRound size={16} /><span>Roles, membership, and entitlements resolved centrally</span></div></div></aside><main className="auth-main"><div className="auth-card"><div className="auth-intent"><span>Entry intent</span><strong>{current.title}</strong><p>{current.destination}</p></div>{children}</div></main></div>
}

function ClerkSignIn({ destination }: { destination: string }) {
  const { navigate } = useFlow()
  const { isLoaded, isSignedIn } = useAuth()
  return <AuthFrame intent={sessionStorage.getItem('spine-entry-intent') as EntryIntent || 'platform'}>
    <div className="onboarding-heading"><span>Secure organization access</span><h2>Continue with One Auth</h2><p>Clerk verifies the session. Platform separately verifies tenant, workspace, profile membership, and entitlements.</p></div>
    {!isLoaded && <div className="auth-loading" role="status">Loading the secure session boundary…</div>}
    {isLoaded && !isSignedIn && <><Notice>The sign-in flow is provided by Clerk. No password or session token is collected by this application screen.</Notice><SignInButton mode="modal"><Button variant="primary" className="full-width"><LockKeyhole size={15} />Sign in securely<ArrowRight size={14} /></Button></SignInButton></>}
    {isLoaded && isSignedIn && <div className="auth-session-ready"><ShieldCheck size={24} /><h3>Clerk session verified</h3><p>Continue to resolve organization membership and workspace authority. Signed-in does not mean a tenant or runtime profile is verified.</p><Button variant="primary" className="full-width" onClick={() => navigate(destination)}>Continue to authorized destination<ArrowRight size={14} /></Button></div>}
    <div className="auth-readiness"><span>Verification boundary</span><div><Pill>Clerk session</Pill><Pill>Tenant verification required</Pill><Pill>Workspace verification required</Pill></div></div>
  </AuthFrame>
}

export function OneAuthPage() {
  const configuration = trpc.platform.identity.configuration.useQuery()
  const discovery = trpc.platform.identity.discovery.useQuery()
  const intent = sessionStorage.getItem('spine-entry-intent') as EntryIntent || 'platform'
  const destination = intent === 'workspace' ? 'workspace-handoff' : intent === 'ai-host' ? 'hosts' : intent === 'invitation' ? 'accept-invite' : 'onboarding'
  if (clerkEnabled) return <ClerkSignIn destination={destination} />
  return <AuthFrame intent={intent}><div className="onboarding-heading"><span>Configuration required</span><h2>Connect Clerk to enable sign-in</h2><p>A real session cannot be created until the frontend publishable key and backend verification contract are configured.</p></div><Notice tone="warning" title="Preview sign-in is disabled">No email, password, OAuth grant, tenant, or workspace is accepted as proof by this screen.</Notice><DefinitionList items={[["Frontend", <code>VITE_CLERK_PUBLISHABLE_KEY · required</code>], ["JWT template", <code>spine-runtime</code>], ["Backend JWKS", configuration.data?.configured ? <Pill>Configured</Pill> : <Pill>Not configured</Pill>], ["Issuer metadata", discovery.data?.state === 'observed' ? <Pill>Observed</Pill> : <Pill>Not observed</Pill>], ["Required claims", 'runtime_profile · tenant_id · workspace_id · profile_verified']]} /><Button variant="primary" className="full-width" disabled><LockKeyhole size={15} />Sign in unavailable until configured</Button></AuthFrame>
}

export function InvitationPage() {
  const { navigate, notify } = useFlow()
  const input = readOnboardingInput()
  return <div className="invitation-page"><header className="entry-topbar"><Mark /><button onClick={() => navigate('welcome')}>Choose another entry<ArrowRight size={14} /></button></header><main className="invitation-card"><span className="invite-badge"><Users size={17} /></span><div className="onboarding-heading"><span>Organization invitation</span><h2>Join Example Technologies</h2><p>Priya Nair invited you as Customer Success Manager. Review the authorized scope before continuing.</p></div><Notice>Accepting an invitation does not create a second integration ecosystem. You inherit only the organization’s authorized context and capabilities.</Notice><DefinitionList items={[["Organization", 'Example Technologies Private Limited'], ["Role", 'Customer Success Manager'], ["Workspace", 'Revenue · Production'], ["Business model", 'Product-based · SaaS'], ["Objectives", input.objectives.map(item => `${item.label} ${item.target}`).join(' · ')], ["MCP Pool", 'Authorized organizational subset']]} /><div className="invite-section"><h3>Authorized applications</h3><div className="invite-apps">{input.applications.map(app => <span key={app}><BrandLogo id={app} size="sm" />{app}</span>)}</div></div><div className="invite-section"><h3>Your working experience</h3><div className="invite-experiences"><div><AppWindow size={17} /><strong>Human Workbench</strong><p>Customer health, renewals, adoption, tasks, and account commitments.</p></div><div><Sparkles size={17} /><strong>AI Workbench</strong><p>Role-aware Twin, account intelligence, proposals, and continuity.</p></div><div><Workflow size={17} /><strong>Platform</strong><p>Permission-based integrations, capabilities, policies, and execution evidence.</p></div></div></div><footer className="invitation-actions"><Button onClick={() => navigate('welcome')}>Decline</Button><Button variant="primary" onClick={() => { saveEntryIntent('invitation'); notify('Invitation scope accepted in preview · no membership write occurred'); navigate('workspace-handoff') }}>Review authorized workspace<ArrowRight size={14} /></Button></footer></main></div>
}

export function WorkspaceHandoffPage() {
  const { navigate, notify } = useFlow()
  const input = readOnboardingInput()
  const projection = getWorkbenchProjection(input.role)
  const [mode, setMode] = useState('Application Mode')
  const [domainId, setDomainId] = useState(projection.domains[0])
  const [viewIndex, setViewIndex] = useState(0)
  const [draft, setDraft] = useState('Summarize the current evidence, owner, and next verified action for this role view.')
  const visibleViews = projection.views.filter(item => item.domainId === domainId)
  const view = visibleViews[viewIndex] || visibleViews[0]
  const selectDomain = (id: string) => { setDomainId(id); setViewIndex(0) }
  return <div className="flow-page"><header className="flow-page-header"><div><span>Role-configured Workbench · {projection.eyebrow}</span><h1>{projection.title}</h1><p>{projection.description}</p></div><div className="flow-page-actions"><Button onClick={() => notify('Human Workbench opens separately · external destination is not configured in this preview')}>Open Human Workbench</Button><Button variant="primary" onClick={() => navigate('twin')}>Open AI Workbench<ArrowRight size={14} /></Button></div></header>
    <div className="workspace-context-banner"><div><Building2 size={18} /><span><strong>{input.organization}</strong><small>{input.workspace} · {input.environment} · {input.role}</small></span></div><Pill>Role projection applied</Pill></div>
    <Notice title="Configured during onboarding">Your role, business model, objectives, permissions, and organization context determine these Workbench views. Application and Canvas modes use the same underlying records.</Notice>
    <div className="workbench-mode-bar"><div>{['Application Mode', 'Canvas Mode'].map(item => <button key={item} className={mode === item ? 'active' : ''} onClick={() => setMode(item)}>{item}</button>)}</div><span>Role: <strong>{input.role}</strong></span></div>
    <div className="workbench-domain-tabs" aria-label="Authorized workbench domains">{projection.domains.map(id => <button key={id} className={domainId === id ? 'active' : ''} onClick={() => selectDomain(id)}>{domainViews[id][0].domainLabel}</button>)}</div>
    {mode === 'Application Mode' ? <div className="workbench-view-grid">{visibleViews.map((item, index) => <section key={item.title}><div className="workbench-view-heading"><span>0{index + 1}</span><div><small className="domain-label">{item.domainLabel}</small><h2>{item.title}</h2><p>{item.description}</p></div><Pill>{item.metric}</Pill></div><div className="workbench-record-list">{item.sample.map(row => <div key={row[0]}><strong>{row[0]}</strong><span>{row[1]}</span><Pill>{row[2]}</Pill></div>)}</div><Button onClick={() => { setViewIndex(index); setMode('Canvas Mode') }}>Preview {item.title}<ArrowRight size={14} /></Button></section>)}</div> : <div className="workbench-canvas"><aside>{visibleViews.map((item, index) => <button key={item.title} className={viewIndex === index ? 'active' : ''} onClick={() => setViewIndex(index)}><span>0{index + 1}</span><strong>{item.title}</strong><small>{item.metric}</small></button>)}</aside><section className="canvas-document"><header><div><span>{view.domainLabel} · Live business context</span><h2>{view.title}</h2><p>{view.description}</p></div><Pill>{view.metric}</Pill></header><div className="canvas-kpi-grid">{input.objectives.map(item => <div key={item.id}><strong>{item.target}</strong><span>{item.label}</span><small>Onboarding objective</small></div>)}</div><div className="canvas-block"><span>Connected records</span>{view.sample.map(row => <div key={row[0]}><strong>{row[0]}</strong><p>{row[1]} · {row[2]}</p></div>)}</div><label className="canvas-editor"><span>Working note</span><textarea value={draft} onChange={event => setDraft(event.target.value)} rows={4} /></label><footer><Button onClick={() => { notify('Canvas draft saved locally · no canonical write occurred') }}>Save local draft</Button><Button variant="primary" onClick={() => navigate(view.nextModule)}>Open related Platform evidence<ArrowRight size={14} /></Button></footer></section></div>}
    <div className="workspace-boundary-actions"><div><AppWindow size={17} /><span><strong>Human Workbench</strong><small>Separate registered application · role-aware views shown here as a handoff preview</small></span></div><div><Sparkles size={17} /><span><strong>AI Workbench</strong><small>Role-aware Twin and governed proposals</small></span></div><Button onClick={() => navigate('overview')}>Open Platform<ArrowRight size={14} /></Button></div>
    <Notice title="Product boundary preserved">Human Workbench opens as a separate application. Platform and Workspace share identity, context, role configuration, and governance—not the frontend shell.</Notice>
  </div>
}
