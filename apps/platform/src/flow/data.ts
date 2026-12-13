import {
  Activity, AppWindow, BookOpen, CheckCheck, CloudCog, Code2, GitBranch, Globe2,
  HeartPulse, Home, Layers3, Library, PlugZap, Rocket, Settings2, Sparkles,
  type LucideIcon,
} from 'lucide-react'

export type FlowId = 'home' | 'connect' | 'context' | 'govern' | 'operate' | 'develop' | 'modules'
export type ModuleDef = { id: string; label: string; section: string; flow: FlowId; description: string }

export const flowMeta: Record<FlowId, { title: string; subtitle: string; icon: LucideIcon }> = {
  home: { title: 'Workspace', subtitle: 'Your next verified action', icon: Home },
  connect: { title: 'Connect & Activate', subtitle: 'Discover → Connect → Activate → Bind', icon: PlugZap },
  context: { title: 'Context & Twin', subtitle: 'Knowledge → Bundle → Governed work', icon: Sparkles },
  govern: { title: 'Govern & Verify', subtitle: 'Approval → Execution → Readback → Evidence', icon: CheckCheck },
  operate: { title: 'Operate & Administer', subtitle: 'Access → Applications → Usage', icon: Settings2 },
  develop: { title: 'Develop & Consume', subtitle: 'SDK → Schema → Entity → Docs', icon: Code2 },
  modules: { title: 'Module Index', subtitle: 'Every destination, organized by capability', icon: Layers3 },
}

const module = (id: string, label: string, section: string, flow: ModuleDef['flow'], description: string): ModuleDef => ({ id, label, section, flow, description })
export const moduleRegistry: ModuleDef[] = [
  module('overview', 'Overview', 'Platform', 'home', 'Workspace state, readiness, and your next verified action.'),
  module('readiness', 'Activity & Readiness', 'Platform', 'home', 'Workspace readiness, decisions, and execution outcomes.'),
  module('connectors', 'Connector Marketplace', 'Connect & Activate', 'connect', 'Discover connectors and inspect lifecycle and prerequisites.'),
  module('mcp-marketplace', 'MCP Marketplace', 'Connect & Activate', 'connect', 'Curated MCP servers, tool packs, and registry submissions.'),
  module('packages', 'Plugins, Skills & Accelerators', 'Connect & Activate', 'connect', 'Versioned assets with connector and host prerequisites.'),
  module('hosts', 'Connected AI Hosts', 'Connect & Activate', 'connect', 'Supported hosts, verified sessions, and separate discovery.'),
  module('integrations', 'Integration Manager', 'Connect & Activate', 'connect', 'Provider connections, OAuth custody, and readback state.'),
  module('activation', 'Activation Manager', 'Connect & Activate', 'connect', 'Resumable activation with independent readback.'),
  module('configuration', 'Configuration Manager', 'Connect & Activate', 'connect', 'Compiled configuration, drift, and governed promotion.'),
  module('routes', 'Integration Routes & Mapping', 'Connect & Activate', 'connect', 'Governed routes into Spine Fabric entities.'),
  module('metadata-discovery', 'Metadata Discovery', 'Integration Manager', 'connect', 'Inspect authorized source fields, types, samples, and provider identities.'),
  module('auto-mapper', 'Auto Mapping Studio', 'Integration Manager', 'connect', 'Review deterministic source-to-canonical mappings and typed sample previews.'),
  module('loop-mapper', 'Loop Mapper', 'Integration Manager', 'connect', 'Configure independent inbound and governed outbound synchronization policies.'),
  module('capabilities', 'Capability Fabric & MCP Pool', 'Connect & Activate', 'connect', 'Runtime capabilities, bindings, and JSON-RPC inspection.'),
  module('bindings', 'Profile & Runtime Bindings', 'Connect & Activate', 'connect', 'Compile-time discovery and runtime binding evidence.'),
  module('memory', 'Memory & Knowledge', 'Context & Twin', 'context', 'Living business context with provenance and freshness.'),
  module('triage', 'Memory Planes & Triage', 'Context & Twin', 'context', 'Review observations before governed promotion.'),
  module('fabric', 'Book of Records & Spine Fabric', 'Context & Twin', 'context', 'Canonical records, relationships, revisions, and evidence.'),
  module('schema-builder', 'Schema Builder', 'Spine Fabric', 'develop', 'Extend protected canonical entities with validated, versioned local schema drafts.'),
  module('relationship-builder', 'Relationship Builder', 'Spine Fabric', 'develop', 'Define entity cardinality, relationship drafts, and identity keys.'),
  module('bundles', 'Context Bundles & Projections', 'Context & Twin', 'context', 'Exact actor, application, and agent read scope.'),
  module('kpi-catalog', 'KPI Catalog', 'Business Intelligence', 'context', 'Browse reusable KPI templates across 13 business domains.'),
  module('kpi-mapper', 'KPI Mapper', 'Business Intelligence', 'context', 'Map canonical dependencies, formulas, lineage, windows, and KPI previews.'),
  module('goal-mapper', 'Goal Mapper', 'Business Intelligence', 'context', 'Link objectives, owners, targets, and thresholds to KPI lineage.'),
  module('files', 'Files & Media', 'Context & Twin', 'context', 'Authorized documents and media with retrieval evidence.'),
  module('checkpoints', 'Continuity & Checkpoints', 'Context & Twin', 'context', 'Cross-host checkpoints with scope comparison.'),
  module('pipelines', 'Pipelines & Event Backbone', 'Context & Twin', 'context', 'Ingestion, knowledge refresh, durable queues, and replay.'),
  module('twin', 'Twin Home & Chat', 'Context & Twin', 'context', 'Authorized work with Twin and governed proposals.'),
  module('agents', 'Agents & Live Runs', 'Context & Twin', 'context', 'Delegated runs, scope, model state, and policy decisions.'),
  module('models', 'Models & Routing', 'Context & Twin', 'context', 'Admitted models, runnable providers, fallbacks, and budgets.'),
  module('playground', 'Playground & Evaluations', 'Context & Twin', 'context', 'Read-only comparisons, evaluations, and traces.'),
  module('approvals', 'Approvals & Execution', 'Govern & Verify', 'govern', 'Human approval over immutable execution plans.'),
  module('policies', 'Governance Policies', 'Govern & Verify', 'govern', 'Effective rules, approvers, plan freeze, and audit requirements.'),
  module('executions', 'Hermes Executions & Readback', 'Govern & Verify', 'govern', 'Execution receipts compared with independent readback.'),
  module('audit', 'Fortress Audit & Traces', 'Govern & Verify', 'govern', 'Identity, policy, approval, dispatch, readback, and version evidence.'),
  module('observability', 'Observability & Health', 'Govern & Verify', 'govern', 'Gateway telemetry and explicit observation state.'),
  module('services', 'Service Management', 'Operate & Administer', 'operate', 'Declared service contracts and observed runtime evidence.'),
  module('admin-overview', 'Admin Console', 'Operate & Administer', 'operate', 'Recovered read-only estate overview with service, environment, and Decision Center evidence.'),
  module('estate', 'Estate', 'Operate & Administer', 'operate', 'Resource-class estate with unavailable observations explicit.'),
  module('deployment', 'Deployment & Release', 'Operate & Administer', 'operate', 'Release candidates, plan freeze, and reversible proposals.'),
  module('incidents', 'Incidents & Change', 'Operate & Administer', 'operate', 'Incident evidence and change timelines without assumed causation.'),
  module('secrets', 'Secrets & Bindings', 'Operate & Administer', 'operate', 'Metadata-only binding health without secret values.'),
  module('data-operations', 'Data Operations', 'Operate & Administer', 'operate', 'Backup, restore, retention, residency, and deletion evidence.'),
  module('api', 'API Playground', 'Operate & Administer', 'operate', 'Safe request inspection with scope and correlation evidence.'),
  module('keys', 'API Keys & Service Principals', 'Operate & Administer', 'operate', 'Expiring scoped identities and credential lifecycle.'),
  module('webhooks', 'Webhooks & Deliveries', 'Operate & Administer', 'operate', 'Receiver health, attempts, and authorized payload metadata.'),
  module('requests', 'Request Logs & Usage', 'Operate & Administer', 'operate', 'Request evidence, principals, usage windows, and correlation.'),
  module('organization', 'Organization & Workspaces', 'Operate & Administer', 'operate', 'Workspace scope, isolation, residency, and membership.'),
  module('access', 'Members & One Access', 'Operate & Administer', 'operate', 'Deny-wins access simulation, roles, and sessions.'),
  module('auth-security', 'One Auth & Security', 'Operate & Administer', 'operate', 'Identity configuration, posture, and sessions.'),
  module('usage', 'Usage & Metering', 'Operate & Administer', 'operate', 'Measured operational work separated from plan limits.'),
  module('billing', 'Billing', 'Operate & Administer', 'operate', 'Plan, invoices, measured usage, and quota evidence.'),
  module('apps', 'Application Registry', 'Operate & Administer', 'operate', 'Client registration and entitlement-driven switching.'),
  module('sdk-manager', 'SDK Manager', 'Develop & Consume', 'develop', 'Discover SDK contracts, quickstarts, MCP hosts, and safe client configuration.'),
  module('schema-registry', 'Schema Registry', 'Develop & Consume', 'develop', 'Browse business schemas, versions, fields, compatibility, and evidence.'),
  module('entity360', 'Entity360', 'Develop & Consume', 'develop', 'Inspect records, relationships, source evidence, and revision history together.'),
  module('documentation', 'Documentation', 'Develop & Consume', 'develop', 'Search customer guides, SDK references, governance contracts, and troubleshooting.'),
  module('architecture-decisions', 'Architecture Decisions', 'Develop & Consume', 'develop', 'Accepted architecture decisions, evidence paths, and invariants preserved as queryable source data.'),
  module('environment', 'Environment & Deployment', 'Operate & Administer', 'operate', 'Frontend, runtime, persistence, preview policy, health, and headless API bindings for each environment.'),
  module('inbox', 'Unified Inbox', 'Workspace', 'home', 'Approvals, incidents, and system events in scope.'),
  module('settings', 'Settings & Help', 'Workspace', 'home', 'Profile, preferences, consent, support, and diagnostics.'),
  module('evidence', 'Compliance & Evidence Centre', 'Govern & Verify', 'govern', 'Scoped evidence by policy, correlation, and retention.'),
  module('prompts', 'Prompts & Slash Commands', 'Agentic Home', 'context', 'Versioned prompts, variables, bindings, and safe tests.'),
  module('agentic-tools', 'Tools & MCP', 'Agentic Home', 'context', 'Mounted tools with effective scope and execution authority.'),
  module('agentic-skills', 'Skills', 'Agentic Home', 'context', 'Reusable skills with compatible hosts and bindings.'),
  module('knowledge-mounts', 'Living Knowledge Mounts', 'Agentic Home', 'context', 'Living knowledge mounted at explicit revisions.'),
  module('agentic-files', 'Files (Read)', 'Agentic Home', 'context', 'Read-only authorized files for the current session.'),
  module('agentic-memory', 'Memory', 'Agentic Home', 'context', 'Personal and agentic memory with consent and isolation.'),
  module('agentic-bundles', 'Context Bundles', 'Agentic Home', 'context', 'Scoped context snapshots attached to work sessions.'),
  module('evaluations', 'Evaluations', 'Agentic Home', 'context', 'Grounding, accuracy, policy compliance, and evidence.'),
  module('artifacts', 'Artifacts & Canvas', 'Agentic Home', 'context', 'Versioned artifacts with source-session provenance.'),
  module('shared-sessions', 'Shared Sessions', 'Agentic Home', 'context', 'Authorized sessions with explicit audience and revision.'),
  module('functions', 'Functions & Pipelines', 'Agentic Home', 'context', 'Versioned functions, bindings, tests, and run evidence.'),
  module('agentic-settings', 'Agentic Home Settings', 'Agentic Home', 'context', 'Preferences, memory consent, tools, and host sessions.'),
  module('workbench', 'Human Workbench', 'Workspace', 'home', 'Role-aware operational work with domain views, canvas mode, and living memory.'),
  module('customer-zero', 'Customer Zero', 'Workspace', 'home', 'Founder workspace for Spine InnovTech with agentic operations, base schema, and handover.'),
  module('work-dashboard', 'Work Dashboard', 'Workspace', 'home', 'Consolidated work dashboard with overview, goals, workstreams, deliverables, and roadmap.'),
]

export const journey = ['overview', 'connectors', 'integrations', 'activation', 'bindings', 'memory', 'bundles', 'twin', 'approvals', 'executions', 'audit', 'observability', 'access', 'apps', 'usage']
export const getModule = (id: string) => moduleRegistry.find(item => item.id === id) || moduleRegistry[0]
export const getFlow = (id: string): FlowId => getModule(id).flow
export const flowSteps = (flow: FlowId) => {
  if (flow === 'connect') return journey.slice(1, 5)
  if (flow === 'context') return journey.slice(5, 8)
  if (flow === 'govern') return journey.slice(8, 12)
  if (flow === 'operate') return journey.slice(12, 15)
  if (flow === 'develop') return ['sdk-manager', 'schema-registry', 'entity360', 'documentation']
  return []
}
export const nextInJourney = (id: string, direction: 1 | -1 = 1) => {
  const index = journey.indexOf(id)
  return journey[Math.max(0, Math.min(journey.length - 1, index + direction))]
}

export const connectorFixtures = [
  { id: 'salesforce', name: 'Salesforce', category: 'CRM', version: '3.8.2', stage: 'Healthy', description: 'Accounts, contacts, opportunities, and approved write-back capabilities.', routes: ['Spine Connector', 'Managed OAuth'] },
  { id: 'hubspot', name: 'HubSpot', category: 'Marketing', version: '2.6.0', stage: 'Enabled', description: 'CRM context, engagement history, lists, and lifecycle synchronization.', routes: ['Spine Connector', 'Native MCP'] },
  { id: 'slack', name: 'Slack', category: 'Collaboration', version: '4.1.1', stage: 'Authorized', description: 'Authorized channel context, decisions, and conversation evidence.', routes: ['Managed OAuth', 'Native MCP'] },
  { id: 'notion', name: 'Notion', category: 'Knowledge', version: '1.9.4', stage: 'Bound', description: 'Living documents, structured knowledge, and source-page lineage.', routes: ['Spine Connector', 'Managed OAuth'] },
  { id: 'google-drive', name: 'Google Drive', category: 'Files', version: '2.2.3', stage: 'Installed', description: 'Authorized files, media, and continuously indexed document context.', routes: ['Managed OAuth'] },
  { id: 'zendesk', name: 'Zendesk', category: 'Support', version: '2.0.8', stage: 'Available', description: 'Cases, service signals, resolution knowledge, and escalation context.', routes: ['Spine Connector', 'Native MCP'] },
]

export const aiHosts = [
  ['Kimi', 'Host-connected tools + MCP', 'Observed · readback matched'], ['ChatGPT', 'Manifest + MCP', 'Not configured'], ['Claude', 'MCP connector', 'Sample session'], ['Gemini', 'Extension package', 'Not configured'],
  ['Cursor', 'MCP configuration', 'Sample session'], ['GitHub Copilot', 'Extension package', 'Not configured'], ['Microsoft 365 Copilot', 'Declarative agent', 'Not configured'],
  ['Windsurf', 'MCP configuration', 'Sample session'], ['Perplexity', 'Connector package', 'Not configured'], ['Grok', 'MCP configuration', 'Not configured'],
]

export const livingNotes = [
  { id: 'note-184', title: 'Enterprise Renewal Playbook & Pricing Guardrails', collection: 'Active Accounts & Renewals', version: 'v12', freshness: 'Sample · 4m ago', summary: 'Renewal strategy, commercial guardrails, stakeholder commitments, and linked evidence for enterprise accounts.' },
  { id: 'note-176', title: 'Northstar Architecture Notes', collection: 'Engineering & Architecture', version: 'v8', freshness: 'Sample · 12m ago', summary: 'Current architecture decisions, open constraints, runtime dependencies, and verified review outcomes.' },
  { id: 'note-161', title: 'Q3 Executive Review', collection: 'Meeting Briefs', version: 'v5', freshness: 'Sample · yesterday', summary: 'Decisions, commercial context, risks, and owned commitments from the executive review.' },
]

export const icons = { Activity, AppWindow, BookOpen, CloudCog, GitBranch, Globe2, HeartPulse, Library, Rocket }
