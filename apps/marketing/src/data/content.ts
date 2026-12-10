export const contactHref =
  'mailto:connect@integratewise.co?subject=SpineWorkspace%20working%20session&body=Tell%20us%20about%20the%20operational%20workflow%20you%20want%20to%20connect.'

export const navigation = [
  { label: 'Platform', to: '/platform' },
  { label: 'Workbench', to: '/workbench' },
  { label: 'Solutions', to: '/solutions' },
  { label: 'Company', to: '/company' },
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
