export const contactHref =
  'mailto:connect@integratewise.co?subject=SpineWorkspace%20working%20session&body=Tell%20us%20about%20the%20operational%20workflow%20you%20want%20to%20connect.'

export const navigation = [
  { label: 'Platform', to: '/platform' },
  { label: 'Services', to: '/services' },
  { label: 'Workbench', to: '/workbench' },
  { label: 'Solutions', to: '/solutions' },
  { label: 'Company', to: '/company' },
]

export type PlatformService = {
  slug: string
  label: string
  title: string
  summary: string
  question: string
  deliverables: string[]
  outcomes: string[]
}

export const platformServices: PlatformService[] = [
  {
    slug: 'integration-architecture',
    label: 'Integration architecture',
    title: 'Start with the business question, then map the systems around it.',
    summary:
      'We map your applications, records, identity boundaries, data ownership, and operating decisions before choosing what to connect. The result is an implementation path tied to a useful business outcome—not a connector inventory.',
    question: 'Which applications hold the signals we need, and what decision should they improve?',
    deliverables: [
      'Application and system-of-record map',
      'Source-to-KPI and operational-decision map',
      'Identity, access, and ownership boundaries',
      'Phased implementation and rollout plan',
    ],
    outcomes: [
      'A focused first integration scope',
      'Clear accountability for every source and KPI',
      'A practical path from existing tools to a connected operation',
    ],
  },
  {
    slug: 'connector-delivery',
    label: 'Connector implementation',
    title: 'Make the data move reliably between the tools you already use.',
    summary:
      'We implement and configure authorized connections, API and webhook flows, synchronization schedules, and operational monitoring. Source lineage and readiness evidence stay attached so your team can see where information came from and whether the flow is ready.',
    question: 'Which records and events need to move, under what access, and at what freshness?',
    deliverables: [
      'Tenant-authorized connector configuration',
      'Source-linked ingestion and event flows',
      'Validation, retry, replay, and monitoring setup',
      'Connection runbook and readiness evidence',
    ],
    outcomes: [
      'Less manual copying between systems',
      'Traceable operational data with visible freshness',
      'A supportable integration instead of a one-off connection',
    ],
  },
  {
    slug: 'kpi-intelligence',
    label: 'KPI intelligence',
    title: 'Turn disconnected activity into measures your team can act on.',
    summary:
      'We work with your team to define each KPI, its owner, source systems, calculation, freshness, and next action. The same business context can power executive measures, role-specific operating views, and customer-specific analytics.',
    question: 'What should the business know now, and what should someone do when the number changes?',
    deliverables: [
      'KPI definitions, formulas, and ownership',
      'Cross-system source and freshness mapping',
      'Role- and business-model-aware KPI views',
      'Drill-down context and operational next actions',
    ],
    outcomes: [
      'Renewal, adoption, pipeline, service, and delivery measures in context',
      'One shared definition instead of competing spreadsheet versions',
      'A KPI that leads to a decision, not just another chart',
    ],
  },
  {
    slug: 'experience-enablement',
    label: 'Workbench & frontend enablement',
    title: 'Put the result where your people already work.',
    summary:
      'Use the Human Workbench for role-aware operational views, embed the intelligence in your own frontend through Platform contracts, or give approved AI hosts scoped access through MCP. Adoption of a new interface is optional.',
    question: 'Where should this intelligence appear: Workbench, your application, an AI host, or all three?',
    deliverables: [
      'Role-aware Workbench configuration',
      'API, SDK, event, and frontend integration guidance',
      'Scoped MCP and AI-host enablement',
      'Administrator handover and team enablement',
    ],
    outcomes: [
      'KPIs and context inside the experience your team prefers',
      'No requirement to replace systems of record',
      'One platform underneath every authorized consumption surface',
    ],
  },
]

export const serviceEngagement = [
  {
    label: 'Frame',
    title: 'Choose one business question.',
    description: 'Bring the current applications, the decision that needs improvement, and the KPI that would make progress visible.',
  },
  {
    label: 'Connect',
    title: 'Establish the smallest useful flow.',
    description: 'Authorize only the required systems, preserve source context, and make readiness and freshness visible.',
  },
  {
    label: 'Prove',
    title: 'Validate the measure with its owner.',
    description: 'Confirm the definition, source coverage, and operational action before expanding the scope.',
  },
  {
    label: 'Extend',
    title: 'Add surfaces and systems deliberately.',
    description: 'Expand to more roles, KPIs, applications, AI hosts, or governed actions on the same Platform foundation.',
  },
]

export const kpiExamples = [
  {
    domain: 'Customer success',
    measures: 'Renewal coverage · Adoption · Time to value',
    sources: 'CRM · Product usage · Support · Conversations',
  },
  {
    domain: 'Revenue operations',
    measures: 'Pipeline movement · Conversion · Expansion signals',
    sources: 'CRM · Billing · Meetings · Email',
  },
  {
    domain: 'Service operations',
    measures: 'Cycle time · SLA attainment · Exception backlog',
    sources: 'Tickets · Projects · Messaging · Operational records',
  },
  {
    domain: 'Delivery leadership',
    measures: 'Utilization · Milestone confidence · Delivery margin',
    sources: 'Project delivery · Time tracking · Finance · Staffing',
  },
]

export type WorkflowStep = {
  id: string
  label: string
  title: string
  description: string
  detail: string
  capabilities: string[]
  position: { left: string; top: string }
}

export const workflowSteps: WorkflowStep[] = [
  {
    id: 'connect',
    label: 'Connect',
    title: 'Bring the systems into view.',
    description:
      'Discover connectors, inspect their requirements, and activate each connection without mistaking catalogue visibility for execution authority.',
    detail:
      'CRM, email, meetings, documents, chat, tickets, and operational systems remain distinct. SpineWorkspace makes their work visible together.',
    capabilities: ['Integration Manager', 'Connector Marketplace', 'Activation'],
    position: { left: '12%', top: '12%' },
  },
  {
    id: 'context',
    label: 'Context',
    title: 'Assemble the context the work needs.',
    description:
      'Bring verified records, living knowledge, memory, and source provenance into a scoped bundle for the person, session, or agent doing the work.',
    detail:
      'Freshness and provenance stay attached, so a useful answer never has to pretend it is canonical truth.',
    capabilities: ['Living context', 'Memory planes', 'Spine Fabric'],
    position: { left: '68%', top: '8%' },
  },
  {
    id: 'work',
    label: 'Work',
    title: 'Move the work with Twin.',
    description:
      'Work inside Agentic Home, delegate to agents and tools, or use a separately entitled Human Workbench shaped around your role.',
    detail:
      'The model can change. The client can change. The operational thread remains available within the permissions of the workspace.',
    capabilities: ['Twin', 'Agents & tools', 'Models & routing'],
    position: { left: '72%', top: '63%' },
  },
  {
    id: 'approve',
    label: 'Approve',
    title: 'Keep consequential action explicit.',
    description:
      'Twin turns consequential work into a reviewable proposal with a frozen plan, supporting evidence, and a clear decision point.',
    detail:
      'The system drafts. A person confirms. Changed, denied, or expired plans do not silently dispatch.',
    capabilities: ['Proposal', 'planHash', 'Human approval'],
    position: { left: '10%', top: '68%' },
  },
  {
    id: 'verify',
    label: 'Verify',
    title: 'Close the loop with evidence.',
    description:
      'Execution is followed by independent readback, reconciliation, and an inspectable trace before the outcome is treated as complete.',
    detail:
      'The result returns to the originating work item, so the operational record reflects what actually happened.',
    capabilities: ['Hermes readback', 'Reconciliation', 'Fortress Audit'],
    position: { left: '39%', top: '36%' },
  },
]

export const platformCapabilities = [
  {
    title: 'Connect & activate',
    description:
      'Discover providers, manage credentials and scopes, activate connections, and verify readiness as separate steps.',
    items: ['Integration Manager', 'Connector Marketplace', 'Activation Manager', 'Routes & mapping'],
  },
  {
    title: 'Context & memory',
    description:
      'Keep living knowledge, provenance, memory planes, continuity checkpoints, and operational records available to work.',
    items: ['Memory & Knowledge', 'Book of Records', 'Context Bundles', 'Pipelines & events'],
  },
  {
    title: 'Agentic work',
    description:
      'Give Twin access to scoped context, models, agents, prompts, tools, evaluations, and artifacts in one working console.',
    items: ['Twin Home', 'Agents & live runs', 'Models & routing', 'Playground & evaluations'],
  },
  {
    title: 'Execution & evidence',
    description:
      'Move consequential work from proposal to approval, execution, independent readback, reconciliation, and audit.',
    items: ['Approvals & Execution', 'Governance Policies', 'Hermes Readback', 'Fortress Audit'],
  },
  {
    title: 'Operate & administer',
    description:
      'Resolve organization and workspace scope, observe service health, manage deployments, and administer access without hiding missing evidence.',
    items: ['Observability & Health', 'Organization & Workspaces', 'One Auth & Security', 'Usage & Metering'],
  },
  {
    title: 'Build on the contracts',
    description:
      'Use APIs, scoped credentials, webhooks, request evidence, and registered client applications to create your own operational surface.',
    items: ['API Playground', 'Service Principals', 'Webhooks & Deliveries', 'Application Registry'],
  },
]

export const workbenchSurfaces = [
  {
    name: 'Home',
    description: 'Your operational picture across domains: recent work, priorities, commitments, and the thread to resume.',
  },
  {
    name: 'My Work & My Queue',
    description: 'Assigned, delegated, waiting, and Twin-assisted work—ordered by deadlines, dependencies, and business impact.',
  },
  {
    name: 'Inbox & Communications',
    description: 'Email, meetings, chat, calls, mentions, and connector events brought into a prioritized operational flow.',
  },
  {
    name: 'Tasks & Approvals',
    description: 'Manual, workflow, and agent-generated work alongside the decisions that need a human confirmation.',
  },
  {
    name: 'Personal & Knowledge',
    description: 'Notes, documents, brainstorming, organizational knowledge, and continuity memory with clear sharing boundaries.',
  },
  {
    name: 'Work projections',
    description: 'Role-, department-, and industry-shaped views, canvas, skills, agents, workflows, and operational objects.',
  },
]

export type Solution = {
  slug: string
  label: string
  headline: string
  summary: string
  objects: string[]
  outcome: string
  flow: string[]
}

export const solutions: Solution[] = [
  {
    slug: 'account-success',
    label: 'Account Success',
    headline: 'See the account, not another fragmented feed.',
    summary:
      'Bring renewals, customer conversations, meetings, support signals, and commitments into one current account thread.',
    objects: ['Accounts', 'Renewals', 'Health signals', 'QBRs'],
    outcome: 'Walk into every customer moment with the latest evidence and a clear next action.',
    flow: ['Unify account activity', 'Assemble current context', 'Draft the follow-up', 'Review and verify'],
  },
  {
    slug: 'business-operations',
    label: 'Business Operations',
    headline: 'Run the process without chasing the process.',
    summary:
      'Connect requests, approvals, documents, workflows, and operational records so work keeps moving with its context intact.',
    objects: ['Requests', 'Workflows', 'SLAs', 'Decisions'],
    outcome: 'Spend less time reconstructing status and more time resolving the work itself.',
    flow: ['Capture the request', 'Route with context', 'Confirm the decision', 'Read back the outcome'],
  },
  {
    slug: 'founder-personal',
    label: 'Founder & Personal Ops',
    headline: 'Keep the threads only you usually hold.',
    summary:
      'Carry priorities, notes, meetings, decisions, and commitments across sessions without turning personal memory into shared truth by default.',
    objects: ['Priorities', 'Commitments', 'Notes', 'Decisions'],
    outcome: 'Resume the right thread with the context you had when you left it.',
    flow: ['Capture the thought', 'Link the commitment', 'Resume with Twin', 'Share deliberately'],
  },
  {
    slug: 'revenue',
    label: 'Sales & Revenue Ops',
    headline: 'Carry the whole customer story into every deal.',
    summary:
      'Keep opportunities, emails, meetings, approvals, and forecasts connected to the same operational record.',
    objects: ['Opportunities', 'Pipeline', 'Forecasts', 'Deal approvals'],
    outcome: 'Make the next customer action with current context, not a partial CRM view.',
    flow: ['Link deal activity', 'Surface the signal', 'Prepare the action', 'Verify the write-back'],
  },
  {
    slug: 'product-engineering',
    label: 'Product & Engineering',
    headline: 'Keep the decision attached to the delivery.',
    summary:
      'Connect initiatives, specifications, releases, incidents, and operational evidence without separating intent from execution.',
    objects: ['Initiatives', 'Specifications', 'Releases', 'Incidents'],
    outcome: 'Understand what changed, why it changed, and what the system actually observed.',
    flow: ['Assemble the brief', 'Track the change', 'Review the release', 'Inspect the evidence'],
  },
  {
    slug: 'support-service',
    label: 'Support & Service',
    headline: 'Start with the whole case, not the last message.',
    summary:
      'Bring tickets, customer history, product knowledge, escalations, and follow-ups into a single service thread.',
    objects: ['Cases', 'Escalations', 'Knowledge', 'Follow-ups'],
    outcome: 'Resolve with the full history visible and every follow-through attached to the case.',
    flow: ['Unify case history', 'Retrieve source-linked knowledge', 'Draft the response', 'Confirm and reconcile'],
  },
]

export const companyPrinciples = [
  {
    title: 'Outcome before mechanism',
    description: 'The work should feel simpler. The architecture should do the hard part without becoming the user’s new job.',
  },
  {
    title: 'Context belongs to the workspace',
    description: 'Models, tools, and interfaces can change. Operational context should remain portable, scoped, and owned by the customer.',
  },
  {
    title: 'People author consequential action',
    description: 'AI can prepare, recommend, and draft. Consequential execution keeps an explicit human decision in the loop.',
  },
  {
    title: 'Evidence over confidence',
    description: 'A declaration is not an observation. An execution is not a verified outcome. The product keeps those truths separate.',
  },
  {
    title: 'Separate surfaces, shared contracts',
    description: 'The Platform, Human Workbench, and customer-built clients can remain distinct without fragmenting the underlying work.',
  },
]
