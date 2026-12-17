const contactEmail = 'connect@integratewise.co'

export const contactHref =
  `mailto:${contactEmail}?subject=${encodeURIComponent('SpineWorkspace working session')}&body=${encodeURIComponent('Tell us about the operational workflow you want to connect.')}`

const assessmentBrief = [
  'Business model:',
  'Role or team:',
  'KPI or decision gap:',
  'Current source systems:',
  'Preferred surface (Human Workbench / our frontend / not sure):',
  'Technical owner:',
  'Target timing:',
  'Current baseline (time, delay, risk, or manual effort):',
].join('\n\n')

export const assessmentHref =
  `mailto:${contactEmail}?subject=${encodeURIComponent('Integration & KPI Assessment')}&body=${encodeURIComponent(assessmentBrief)}`

export const navigation = [
  { label: 'Platform', to: '/platform' },
  { label: 'Services', to: '/services' },
  { label: 'Workbench', to: '/workbench' },
  { label: 'Solutions', to: '/solutions' },
  { label: 'Company', to: '/company' },
  { label: 'Work', to: '/dashboard' },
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
    title: 'KPIs, context & memory',
    description:
      'Define business-model- and role-aware measures with source lineage, freshness, ownership, and the operational context needed to use them.',
    items: ['KPI contracts', 'Lineage & freshness', 'Context Bundles', 'Memory & Knowledge'],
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

export const platformServices = [
  {
    number: '01',
    name: 'Integration & KPI Assessment',
    summary: 'For teams with a recurring decision or KPI gap, but fragmented source context.',
    copy: 'A two-week, fixed-scope assessment covering business-model and role discovery, up to three source families, three KPI definitions, source lineage, feasibility, and a current-state value baseline. The recommended delivery path is explicit before implementation begins.',
    deliverables: ['Approved source and ownership matrix', 'KPI formulas, owners, and refresh needs', 'Capability classification and implementation plan'],
  },
  {
    number: '02',
    name: 'Source Integration Sprint',
    summary: 'For teams ready to authorize the agreed sources and establish reliable operational reads.',
    copy: 'Authorize and activate named sources, then normalize and link the records required by the initial workflow. Scope stays fixed to the agreed systems and objects; unsupported requirements are disclosed rather than absorbed into custom work.',
    deliverables: ['Observed source reads and tenant scope', 'Provenance, freshness, and failure behavior', 'Independent readback where applicable'],
  },
  {
    number: '03',
    name: 'KPI Activation Sprint',
    summary: 'For teams that need business-model- and role-aware measures, not another generic dashboard.',
    copy: 'Configure the agreed KPIs against your operating model. Each measure carries a formula, lineage, owner, refresh cadence, threshold, exclusions, and reconciliation behavior so the number remains explainable in use.',
    deliverables: ['Versioned KPI definitions and lineage', 'Sample reconciliation and discrepancy log', 'Operating threshold and review cadence'],
  },
  {
    number: '04',
    name: 'Workbench or Frontend Enablement',
    summary: 'For teams serving the result in Human Workbench, their own frontend, or a deliberate combination.',
    copy: 'Project the same authorized KPI and context contract into the chosen surface using released Platform interfaces. APIs, SDKs, and supported MCP routes are confirmed for the environment before they enter scope; no duplicate backend or hidden authority is introduced.',
    deliverables: ['Reader and permission parity checks', 'Empty, stale, and failure-state acceptance', 'Responsive surface and contract handoff'],
  },
  {
    number: '05',
    name: 'Managed KPI & Continuity Operations',
    summary: 'For organizations that want recurring operational intelligence with explicit operating ownership.',
    copy: 'A separately scoped recurring service for source-health review, KPI reconciliation, schema-change handling, model-cost review, and outcome reporting. Named sources, response windows, and exclusions remain visible as the system evolves.',
    deliverables: ['Recurring evidence and incident history', 'Freshness, usage, and value review', 'Named operating and escalation ownership'],
  },
] as const

export const kpiExamples = [
  {
    area: 'Account Success',
    measures: ['Renewal coverage', 'Adoption', 'Commitment follow-through'],
  },
  {
    area: 'Technical Account Success',
    measures: ['Integration health', 'Escalation aging', 'Utilization'],
  },
  {
    area: 'Business operations',
    measures: ['Delivery margin', 'Cycle time', 'Exception aging'],
  },
] as const

export const serviceEngagement = [
  {
    number: '01',
    title: 'Assess',
    copy: 'Define the business question, current baseline, source matrix, KPI contracts, consumption surface, and acceptance evidence before implementation.',
  },
  {
    number: '02',
    title: 'Activate',
    copy: 'Establish real identity and authorized source access, observe reads, implement the KPI logic, and reconcile a customer-approved sample.',
  },
  {
    number: '03',
    title: 'Render',
    copy: 'Project the same authorized result into Human Workbench or your frontend, with role relevance, permissions, and reader parity checked.',
  },
  {
    number: '04',
    title: 'Operate and expand',
    copy: 'Review observed value, source health, cost, and limitations. Expand the KPI, role, source, or surface only where the evidence supports it.',
  },
] as const

export const evaluationPackages = [
  {
    name: 'Account Review Continuity',
    start: 'An account review depends on fragmented CRM, support, documents, and prior decisions.',
    deliverable: 'One account with authorized evidence, assembled review context, an AI-prepared next step, a human decision, and an outcome record.',
    role: 'account-success',
  },
  {
    name: 'Renewal Decision',
    start: 'A renewal or risk decision lacks a reliable shared history.',
    deliverable: 'A decision-centered evaluation with goals, stakeholders, evidence, a proposal, approval where needed, and follow-through.',
    role: 'account-success',
  },
  {
    name: 'Technical Escalation',
    start: 'A technical account issue crosses support, engineering, contracts, and customer history.',
    deliverable: 'One escalation with permitted context, clear ownership, a prepared action, and explicit verification requirements.',
    role: 'technical-account-success',
  },
  {
    name: 'Continuity Handoff',
    start: 'Account or technical ownership changes and the story must be rebuilt.',
    deliverable: 'A handoff that preserves authorized context, decisions, open work, and outcome history for the next owner.',
    role: 'technical-account-success',
  },
] as const

export const assessmentInputs = [
  ['Business and role', 'Your business model, the team involved, and the decision or KPI that matters.'],
  ['Current baseline', 'The time, delay, risk, or manual effort in the process today.'],
  ['Source landscape', 'The relevant applications, records, owners, and feasible authorization path.'],
  ['Delivery surface', 'Human Workbench, your own frontend, or a combination you want to evaluate.'],
  ['Technical ownership', 'A named technical owner who can participate in access and verification.'],
  ['Decision timing', 'The evaluation window and the date for a continue, extend, or stop decision.'],
] as const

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
  cta: string
}

export const solutions: Solution[] = [
  {
    slug: 'account-success',
    label: 'Account Success',
    headline: 'Keep the account story, the decision, and the next step together.',
    summary:
      'Bring renewals, customer conversations, support signals, product adoption, and prior commitments into one authorized account thread. Define the KPI against your business model, then carry it into the review and the follow-through.',
    objects: ['Accounts', 'Renewals', 'Adoption signals', 'Decisions'],
    outcome: 'Walk into every account review with traceable KPIs, current evidence, and a clear next action.',
    flow: ['Unify account activity', 'Reconcile the account KPI', 'Prepare the next step', 'Record and verify the outcome'],
    cta: 'Evaluate one account review',
  },
  {
    slug: 'technical-account-success',
    label: 'Technical Account Success',
    headline: 'Carry technical context from escalation to verified resolution.',
    summary:
      'Connect customer history, support, engineering, architecture evidence, contracts, and operational health. Give the technical owner one permitted thread instead of another reconstruction exercise.',
    objects: ['Escalations', 'Architecture evidence', 'Integration health', 'Handoffs'],
    outcome: 'Keep ownership, evidence, and the next action attached through resolution and the subsequent handoff.',
    flow: ['Unify customer and technical history', 'Assemble permitted evidence', 'Prepare a bounded action', 'Verify resolution and continuity'],
    cta: 'Evaluate one technical escalation',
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
  {
    title: 'Normalize once, render anywhere',
    description: 'Define the KPI with its evidence and ownership, then serve the same authorized contract through every permitted surface without a duplicate backend.',
  },
]
