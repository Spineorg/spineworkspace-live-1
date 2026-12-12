export type WorkStatus = 'verified' | 'ready' | 'local' | 'decision' | 'evidence' | 'planned'

export const statusLabels: Record<WorkStatus, string> = {
  verified: 'Verified baseline',
  ready: 'Ready to use',
  local: 'Local / uncommitted',
  decision: 'Decision required',
  evidence: 'Evidence required',
  planned: 'Planned',
}

export const repositoryCommit = '83bdd71045cd5136ba5711f166368efe2231240c'
export const localConsolidationCommit = '8b24aecd525b4118d5c67784c9d62d18eb576b98'
export const repositoryUrl = 'https://github.com/SpineInnovTech/spineworkspace-live-1'
export const repositoryTree = `${repositoryUrl}/tree/${repositoryCommit}`
export const repositoryBlob = `${repositoryUrl}/blob/${repositoryCommit}`

export type Artifact = {
  id: string
  title: string
  type: string
  area: 'Strategy' | 'Product' | 'Engineering' | 'Commercial'
  status: WorkStatus
  description: string
  meta: string
  href: string
  external?: boolean
  download?: boolean
  action: string
}

export const artifacts: Artifact[] = [
  { id: 'business-plan', title: 'Business, Marketing & GTM Plan 2027', type: 'DOCX · 28 pages', area: 'Strategy', status: 'ready', description: 'Repository-aligned business model, Platform Services, launch gates, campaign, financial scenarios, and evaluation templates.', meta: 'Validated 11 Dec 2026', href: './artifacts/SpineWorkspace Business Marketing and GTM Plan 2027.docx', download: true, action: 'Download plan' },
  { id: 'pitch-deck', title: 'Spine Platform & Workspace Pitch Deck', type: 'ZIP · editable deck project', area: 'Commercial', status: 'ready', description: 'Editable narrative covering the Platform, Workbench, customer delivery, market thesis, business model, and GTM.', meta: 'Investor and customer narratives', href: './artifacts/Spine Platform and Workspace Pitch Deck.zip', download: true, action: 'Download deck source' },
  { id: 'project-knowledge', title: 'SpineWorkspace Project Knowledge', type: 'Markdown · reference', area: 'Product', status: 'ready', description: 'Project context and product knowledge used to align the commercial plan and current delivery narrative.', meta: 'Workspace reference', href: './artifacts/SpineWorkspace Project Knowledge.md', download: true, action: 'Download knowledge file' },
  { id: 'payment-skill', title: 'Payment Analysis Skill', type: 'SKILL · reusable package', area: 'Commercial', status: 'ready', description: 'Reusable payment and billing analysis capability for provider routes, subscriptions, usage, credits, and invoicing.', meta: 'Packaged analysis capability', href: './artifacts/payment-analysis.skill', download: true, action: 'Download skill' },
  { id: 'organization-connector-blueprint', title: 'Organization Connector & MCP Blueprint', type: 'Markdown · operating blueprint', area: 'Engineering', status: 'ready', description: 'Department systems of record, connector and domain-pack map, curated registry, risk-separated MCP pools, rollout phases, and production acceptance criteria.', meta: 'Proposed architecture · 11 Dec 2026', href: './artifacts/SpineWorkspace Organization Connector and MCP Blueprint.md', download: true, action: 'Download blueprint' },
  { id: 'source-repository', title: 'SpineWorkspace Monorepo', type: 'GitHub · source repository', area: 'Engineering', status: 'verified', description: 'One canonical operations app, compatibility surfaces, recovered runtime packages, release evidence, and the scoped skill and agent library.', meta: 'Local consolidation 8b24aec · publication pending', href: repositoryUrl, external: true, action: 'Open repository' },
  { id: 'marketplace-repository', title: 'Spine Marketplace', type: 'GitHub · distribution source', area: 'Engineering', status: 'verified', description: 'Public discovery, catalog projections, distribution metadata, and evidence projections consumed through pinned bindings.', meta: 'Pinned revision f280b53e', href: 'https://github.com/NirmalPrinceJ/spine-marketplace', external: true, action: 'Open marketplace source' },
  { id: 'deployment-guide', title: 'Deployment & Runtime Guide', type: 'GitHub · operating document', area: 'Engineering', status: 'verified', description: 'Deployment profiles, runtime topology, environment boundaries, release flow, and configuration requirements.', meta: 'Committed repository document', href: `${repositoryBlob}/DEPLOYMENT.md`, external: true, action: 'Read deployment guide' },
  { id: 'release-evidence', title: 'Release Evidence & SBOM', type: 'GitHub · evidence register', area: 'Engineering', status: 'verified', description: 'Development, Customer Zero, and External Customer release manifests, drift checks, and software bill of materials.', meta: 'Evidence is release-specific', href: `${repositoryTree}/release`, external: true, action: 'Inspect release evidence' },
  { id: 'marketing-site', title: 'SpineWorkspace Marketing Site', type: 'Application · current workspace', area: 'Product', status: 'ready', description: 'Home, Platform, Platform Services, Human Workbench, Solutions, Company, and this linked Work dashboard.', meta: 'Hash-routed static application', href: '/', action: 'Open marketing site' },
  { id: 'platform-console', title: 'Platform Console', type: 'External product surface', area: 'Product', status: 'evidence', description: 'External product entry. Access and production capability claims still depend on deployment, configuration, and current evidence.', meta: 'No production success is implied', href: 'https://platform.spineworkspace.com', external: true, action: 'Open external console' },
]

export type Workstream = { id: string; number: string; title: string; owner: string; status: WorkStatus; summary: string; evidence: string; next: string; href: string; linkLabel: string }

export const workstreams: Workstream[] = [
  { id: 'platform-runtime', number: '01', title: 'Platform runtime & governed execution', owner: 'Platform Engineering', status: 'verified', summary: 'Identity, source authorization, business context, proposals, approvals, execution, readback, reconciliation, and audit remain separate lifecycle states.', evidence: 'Committed baseline includes the governed execution loop and authenticated MCP runtime. Production provider proof remains a separate gate.', next: 'Preserve the committed lifecycle through publication and live-provider acceptance.', href: `${repositoryTree}/apps/platform`, linkLabel: 'Platform source' },
  { id: 'marketplace-onboarding', number: '02', title: 'Marketplace onboarding & bindings', owner: 'Platform + Marketplace', status: 'verified', summary: 'Connect public discovery to tenant-scoped installation, authorization, activation, and runtime eligibility without collapsing those states.', evidence: 'Full Platform type checking, monorepo builds, and the complete Node 22 regression pass locally. Remote publication remains pending.', next: 'Publish through an authenticated non-force path and independently compare the remote tree.', href: `${repositoryTree}/apps/platform/api/routes`, linkLabel: 'Inspect API routes' },
  { id: 'product-surfaces', number: '03', title: 'Marketing, Platform & Workbench', owner: 'Product Engineering', status: 'verified', summary: 'Independent application shells consume shared contracts while retaining separate releases and user journeys.', evidence: 'The monorepo contains apps/marketing, apps/platform, and apps/workbench with shared role-domain and governance contracts.', next: 'Keep this dashboard linked to the canonical product and source surfaces.', href: `${repositoryTree}/apps`, linkLabel: 'Browse applications' },
  { id: 'agent-library', number: '04', title: 'Agent registry & skill library', owner: 'Agent Platform', status: 'verified', summary: 'Explicit agent-to-skill and tool bindings constrain autonomy, runtime profile, tenant scope, operations, and proposal hashes.', evidence: 'Current registry: 13 skills, 12 agents, and 39 explicit bindings. Agent tests and deterministic skill-index checks pass locally.', next: 'Publish through an authenticated non-force path; do not expand tool or approval authority.', href: `${repositoryTree}/packages/agents`, linkLabel: 'Inspect agent package' },
  { id: 'platform-services', number: '05', title: 'Platform Services & KPI activation', owner: 'Founder + Solutions', status: 'decision', summary: 'Productized assessments, source integration, KPI activation, frontend enablement, and managed operations convert integration expertise into a repeatable offer.', evidence: 'The service catalog and delivery boundaries are defined in the business plan and represented on the Services page.', next: 'Approve scope, acceptance evidence, delivery ownership, and internal pricing hypotheses.', href: '/services', linkLabel: 'Open Services page' },
  { id: 'commercial-launch', number: '06', title: 'Commercial launch & pricing', owner: 'Founder + GTM', status: 'decision', summary: 'Lead with existing-application integration and meaningful KPIs, then convert evaluations into Team or Organization subscriptions.', evidence: 'The 2027 plan contains bottom-up customer targets, a twelve-week campaign, launch gates, and a mixed revenue model.', next: 'Resolve the public pricing canon conflict before campaigns present plans or prices.', href: '/dashboard/commercial', linkLabel: 'Open commercial view' },
  { id: 'production-proof', number: '07', title: 'Production configuration & live proof', owner: 'Engineering + Security', status: 'evidence', summary: 'Production One Auth, provisioning, tenant-owned OAuth, and independent live-provider readback require current environment-specific evidence.', evidence: 'Local tests and development fixtures are not production proof. No live-provider outcome is inferred from API or test success.', next: 'Configure the real environment and capture an independent provider readback before external claims.', href: `${repositoryTree}/release`, linkLabel: 'Review release evidence' },
]

export type Gate = { id: string; title: string; status: WorkStatus; owner: string; due: string; requirement: string; evidence: string; next: string; href: string }

export const gates: Gate[] = [
  { id: 'pricing-canon', title: 'Resolve public pricing policy', status: 'decision', owner: 'Founder + Product', due: '16 Dec 2026', requirement: 'Choose the governing policy for public plans and prices, then align canon, UI, billing configuration, tests, and campaign claims.', evidence: 'The implemented pricing architecture is a commercial hypothesis, not permission to publish every rate.', next: 'Record the decision and coordinated change set.', href: `${repositoryTree}/apps/marketing` },
  { id: 'claim-matrix', title: 'Issue the current claim matrix', status: 'evidence', owner: 'Engineering + Marketing', due: '18 Dec 2026', requirement: 'Classify each capability as verified available, available with limitations, preview/planned, or not demonstrated.', evidence: 'Readiness claims must be tied to dated release evidence, not architectural presence or an older status report.', next: 'Attach current release evidence to every public claim.', href: `${repositoryTree}/docs` },
  { id: 'evaluation-offer', title: 'Approve the evaluation and service offer', status: 'decision', owner: 'Founder + Solutions', due: '21 Dec 2026', requirement: 'Approve one Integration & KPI Assessment, its participant roles, acceptance evidence, delivery owner, and subscription conversion path.', evidence: 'Fixed scope and named deliverables are defined; public service pricing remains an internal decision.', next: 'Publish only the approved scope and supportable claims.', href: '/services' },
  { id: 'agent-release', title: 'Publish the aligned agent registry', status: 'verified', owner: 'Agent Platform', due: 'Before external release', requirement: 'Complete review of agent, skill, documentation, and release-manifest changes without escalating tool or approval authority.', evidence: 'Agent tests and deterministic skill-index checks pass; the recovered registry is committed locally.', next: 'Publish through an authenticated non-force path and verify remote source parity.', href: `${repositoryTree}/packages/agents` },
  { id: 'marketplace-verification', title: 'Complete marketplace-onboarding verification', status: 'verified', owner: 'Platform + Marketplace', due: 'Before external release', requirement: 'Verify discovery, installation, authorization, activation, execution, and reconciliation as distinct authenticated states.', evidence: 'Full Platform and monorepo verification passes locally.', next: 'Publish the bounded change set and independently compare the remote tree.', href: `${repositoryTree}/apps/platform/api` },
  { id: 'production-identity', title: 'Configure production identity and provisioning', status: 'evidence', owner: 'Engineering + Security', due: 'Before production onboarding', requirement: 'Configure verified One Auth principals and the real Platform provisioning/readback contract for the target environment.', evidence: 'Unauthenticated runtime resolution and unconfirmed provisioning must continue to refuse authority or success.', next: 'Capture environment-specific configuration and negative-path evidence.', href: `${repositoryBlob}/DEPLOYMENT.md` },
  { id: 'provider-readback', title: 'Prove live provider execution and readback', status: 'evidence', owner: 'Integration Engineering', due: 'Before execution claims', requirement: 'Authorize a tenant-owned provider connection, execute a governed action, independently read the provider, and reconcile the result.', evidence: 'Development transport and tests do not establish live production OAuth or an independent provider outcome.', next: 'Attach the provider evidence and reconciliation trace to the release gate.', href: `${repositoryTree}/apps/platform/api/routes` },
  { id: 'self-serve-scale', title: 'Open self-serve and paid scale', status: 'planned', owner: 'Founder + GTM + Product', due: 'After activation gates', requirement: 'Verify evaluation CTA, source onboarding, activation event, entitlement, billing reconciliation, support, and attribution end to end.', evidence: 'Payment or account creation alone does not make an unsupported capability available or a workspace active.', next: 'Release acquisition budget only after the evidence review passes.', href: '/dashboard/roadmap' },
]

export const launchPhases = [
  { weeks: '01–02', title: 'Align the source of truth', status: 'decision' as WorkStatus, detail: 'Resolve narrative and pricing policy, issue the claim matrix, confirm the beachhead, and freeze the evaluation scope.', output: 'Approved canon decision · claim register · evaluation charter' },
  { weeks: '03–04', title: 'Package the first proof', status: 'planned' as WorkStatus, detail: 'Prepare the integration assessment, source matrix, KPI definitions, evidence plan, service acceptance, and conversion path.', output: 'Reusable assessment · delivery playbook · instrumented evaluation' },
  { weeks: '05–06', title: 'Run Customer Zero', status: 'evidence' as WorkStatus, detail: 'Observe source reads, KPI lineage, role-aware work, proposal boundaries, and the full verification loop.', output: 'Dated evidence · activation trace · delivery-cost baseline' },
  { weeks: '07–08', title: 'Prove external evaluations', status: 'planned' as WorkStatus, detail: 'Run qualified Account Success and Technical Account Success evaluations with named owners and decision criteria.', output: 'Evaluation outcomes · objections · referenceable learning' },
  { weeks: '09–10', title: 'Publish and generate demand', status: 'planned' as WorkStatus, detail: 'Release only supported claims, practical integration/KPI content, founder outreach, and targeted evaluation conversion assets.', output: 'Claim-compliant campaign · qualified pipeline · attribution' },
  { weeks: '11–12', title: 'Convert and decide scale', status: 'planned' as WorkStatus, detail: 'Review activation, conversion, delivery margin, recurring value, support burden, and remaining evidence gaps.', output: 'Scale / hold decision · next-quarter operating plan' },
]

export const quarters = [
  { quarter: 'Q1', focus: 'Controlled evaluation and Customer Zero', pro: 16, team: 5, organization: 0, arr: '$24,648' },
  { quarter: 'Q2', focus: 'Team conversion and first Organization proof', pro: 40, team: 20, organization: 1, arr: '$118,120' },
  { quarter: 'Q3', focus: 'Repeatable acquisition and delivery discipline', pro: 64, team: 40, organization: 3, arr: '$257,592' },
  { quarter: 'Q4', focus: 'Organization expansion and portfolio review', pro: 120, team: 60, organization: 6, arr: '$423,888' },
]

export const scenarios = [
  { year: '2027', conservative: 0.107, base: 0.424, upside: 1.066 },
  { year: '2028', conservative: 0.55, base: 1.993, upside: 4.168 },
  { year: '2029', conservative: 1.5, base: 5.822, upside: 12.328 },
]

export const commercialTargets = [
  { label: 'User Pro customers', value: '120', note: '2027 exit target' },
  { label: 'Team customers', value: '60', note: '2027 exit target' },
  { label: 'Organization agreements', value: '6', note: '2027 exit target' },
  { label: 'Supported evaluations', value: '24', note: 'Annual Organization funnel' },
]

export const sourceGroups = [
  { id: 'applications', title: 'Applications', summary: 'Independent shells, shared canonical contracts.', items: [
    { name: 'Marketing', path: 'apps/marketing', note: 'Public narrative and evaluation journey' },
    { name: 'Platform', path: 'apps/platform', note: 'Integration, context, governance, and operations' },
    { name: 'Workbench', path: 'apps/workbench', note: 'Role-aware human working surface' },
  ] },
  { id: 'services', title: 'Microservices', summary: 'Nine registered service boundaries in the canonical architecture.', items: [
    { name: 'Gateway', path: 'services/gateway', note: 'Catalog and runtime entry' },
    { name: 'One Auth', path: 'services/one-auth', note: 'Identity and verified principals' },
    { name: 'Marketplace', path: 'services/marketplace', note: 'Discovery and distribution projection' },
    { name: 'MCP Pool', path: 'services/mcp-pool', note: 'Tenant-scoped connector pool' },
    { name: 'Spine Fabric', path: 'services/spine-fabric', note: 'Canonical business context' },
    { name: 'Execution', path: 'services/execution', note: 'Governed execution proxy' },
    { name: 'MCP Connector', path: 'services/mcp-connector', note: 'Authenticated public semantic tools' },
    { name: 'Payment Gateway', path: 'services/payment-gateway', note: 'Provider-neutral billing and entitlement boundary' },
    { name: 'Spine Guide', path: 'services/spine-guide', note: 'Python Engineering Delivery Copilot; provider session unverified' },
  ] },
  { id: 'runtime-packages', title: 'Runtime & shared packages', summary: 'Reusable boundaries for agents, data, integrations, and operations.', items: [
    { name: 'Agents', path: 'packages/agents', note: 'Registry, runner, and proposal hashes' },
    { name: 'Database', path: 'packages/database', note: 'MySQL and PostgreSQL-compatible persistence' },
    { name: 'Integrations', path: 'packages/integrations', note: 'Provider lifecycle and runtime gates' },
    { name: 'Observability', path: 'packages/observability', note: 'Declared, observed, executed, and reconciled states' },
    { name: 'Runtime Profiles', path: 'packages/runtime-profiles', note: 'Development, Customer Zero, External Customer' },
    { name: 'Secrets', path: 'packages/secrets', note: 'Least-privilege provider mappings' },
    { name: 'Role-domain contract', path: 'contracts/role-domains.ts', note: 'Shared role-to-domain projections' },
    { name: 'Public MCP tools', path: 'services/mcp-connector/contracts/public-tools.json', note: 'Ratified public tool allowlist' },
  ] },
  { id: 'skills-evidence', title: 'Skills, documentation & evidence', summary: 'Operational knowledge and release-specific proof remain inspectable.', items: [
    { name: 'Skill index', path: '.agents/skills/index.json', note: 'Checksums and agent bindings' },
    { name: 'Project knowledge', path: 'docs/PROJECT_KNOWLEDGE.md', note: 'Current architecture and boundaries' },
    { name: 'Deployment guide', path: 'DEPLOYMENT.md', note: 'Runtime and deployment profiles' },
    { name: 'Release manifests', path: 'release', note: 'Profile-specific release evidence' },
    { name: 'SBOM', path: 'release/sbom.json', note: 'Package inventory and release hygiene' },
  ] },
]

export const deliveryLoop = [
  { id: 'connect', label: 'Connect', detail: 'Authorized sources', href: '/platform' },
  { id: 'context', label: 'Context', detail: 'Lineage + memory', href: '/platform' },
  { id: 'work', label: 'Work', detail: 'Human + Twin', href: '/workbench' },
  { id: 'govern', label: 'Govern', detail: 'Proposal + approval', href: '/platform' },
  { id: 'verify', label: 'Verify', detail: 'Readback + reconcile', href: '/dashboard/gates' },
]

export type OrganizationGoal = { id: string; number: string; title: string; intent: string; owner: string; status: WorkStatus; keyResults: string[]; href: string; linkLabel: string }

export const organizationGoals: OrganizationGoal[] = [
  { id: 'verified-customer-value', number: 'O1', title: 'Prove verified customer value', intent: 'Make a fresh, traceable KPI from a customer’s existing applications the first proof of value—not a login, connector installation, or API response.', owner: 'Founder + Product + Customer Success', status: 'evidence', keyResults: [
    'Complete 24 supported evaluations; at least 12 reach verified activation (≥50%).',
    'Reach ≥80% verified-active paid accounts by Q4: at least 149 of the 186 planned paying accounts.',
    'Reduce median time from completed source access to first verified KPI to ≤30 days by Q4.',
  ], href: '/dashboard/roadmap', linkLabel: 'Open proof sequence' },
  { id: 'repeatable-platform-services', number: 'O2', title: 'Productize integration and KPI delivery', intent: 'Turn the founder’s integration experience into a repeatable assessment and delivery system with explicit scope, acceptance, cost, and subscription conversion.', owner: 'Founder + Solutions', status: 'decision', keyResults: [
    'Approve one standard Integration & KPI Assessment before external launch.',
    'Give 100% of supported evaluations a named owner, KPI contract, acceptance evidence, and subscription decision.',
    'Create four reusable KPI solution packs by Q4; capture delivery hours and direct cost on 100% of engagements.',
  ], href: '/services', linkLabel: 'Open Platform Services' },
  { id: 'trusted-platform', number: 'O3', title: 'Operate a trusted, evidence-led Platform', intent: 'Keep discovery, authorization, activation, execution, provider readback, and reconciliation separate, with humans retaining consequential authority.', owner: 'Platform Engineering + Security', status: 'evidence', keyResults: [
    'Disposition all eight launch gates before paid scale.',
    'Link 100% of consequential executions to a proposal, approval, independent provider readback, and reconciliation trace.',
    'Hold external release at zero open critical identity, tenant-isolation, or authorization blockers; link 100% of public claims to dated evidence.',
  ], href: '/dashboard/gates', linkLabel: 'Open launch gates' },
  { id: 'commercial-engine', number: 'O4', title: 'Build a qualified commercial engine', intent: 'Lead with existing-application integration and measurable KPI outcomes, then convert proven evaluations into Team and Organization subscriptions.', owner: 'Founder + GTM', status: 'planned', keyResults: [
    'Generate 96 first meetings → 48 qualified opportunities → 24 supported evaluations → 6 Organization agreements.',
    'Exit 2027 with 120 User Pro customers, 60 Team customers, and 6 Organization agreements.',
    'Achieve 50% meeting-to-qualified, 50% qualified-to-evaluation, and 25% evaluation-to-Organization conversion.',
  ], href: '/dashboard/commercial', linkLabel: 'Open commercial model' },
  { id: 'financial-discipline', number: 'O5', title: 'Reach the financial plan without premature scale', intent: 'Build recurring revenue while keeping acquisition spend, delivery cost, entitlement, and cash collection visible and gated by evidence.', owner: 'Founder + Finance', status: 'decision', keyResults: [
    'Reach $423,888 exit ARR and $35,324 exit MRR in Q4 2027.',
    'Release a $30k initial non-payroll tranche; hold the base six-month ceiling at $90k and permit $180k acceleration only after scale gates.',
    'Proposed Q4 guardrails: ≥65% blended gross margin, CAC payback ≤12 months before acceleration, and NRR ≥100% on eligible cohorts.',
    'Reconcile 100% of paid accounts to contract, entitlement, invoice, and collection status every month.',
  ], href: '/dashboard/commercial', linkLabel: 'Review financial scenarios' },
]

export type KpiDefinition = { id: string; category: 'Outcome' | 'Service' | 'Platform' | 'Commercial' | 'Financial'; metric: string; definition: string; target: string; owner: string; cadence: string; source: string; action: string }

export const kpiRegister: KpiDefinition[] = [
  { id: 'verified-active-accounts', category: 'Outcome', metric: 'Verified-active paid accounts', definition: 'Paid accounts with tenant-authorized source access, an approved KPI contract, fresh provider readback, and human KPI consumption in the trailing 30 days.', target: '≥80% by Q4; ≥149 of 186 planned paid accounts', owner: 'Product + Customer Success', cadence: 'Weekly', source: 'Product events + KPI contract + provider readback', action: 'Define the event contract and establish the Customer Zero baseline.' },
  { id: 'supported-evaluations', category: 'Outcome', metric: 'Supported evaluations', definition: 'Qualified evaluations with a named owner, agreed KPI outcome, source access path, acceptance criteria, and subscription decision date.', target: '24 annually; proposed quarterly pacing 4 / 6 / 6 / 8', owner: 'Founder + Solutions', cadence: 'Weekly', source: 'CRM + evaluation charter', action: 'Approve the standard evaluation charter and entry criteria.' },
  { id: 'evaluation-activation', category: 'Outcome', metric: 'Evaluation activation rate', definition: 'Supported evaluations reaching verified activation ÷ supported evaluations started in the cohort.', target: '≥50%; at least 12 of 24 evaluations', owner: 'Product + Solutions', cadence: 'Weekly by cohort', source: 'Evaluation register + activation evidence', action: 'Instrument each activation condition separately; never infer it from account creation.' },
  { id: 'time-to-verified-kpi', category: 'Outcome', metric: 'Time to first verified KPI', definition: 'Median calendar days from completed source access to the first fresh KPI consumed by a human with provider readback.', target: '≤30 days median by Q4; baseline during Customer Zero', owner: 'Solutions + Product', cadence: 'Weekly by cohort', source: 'Source authorization + KPI read timestamps', action: 'Timestamp source readiness and first verified consumption.' },
  { id: 'acceptance-coverage', category: 'Service', metric: 'Evaluation acceptance coverage', definition: 'Supported evaluations with owner, KPI contract, acceptance evidence, and subscription decision ÷ all supported evaluations.', target: '100%', owner: 'Founder + Solutions', cadence: 'Weekly', source: 'Evaluation charter + acceptance record', action: 'Block external evaluation start until the charter is complete.' },
  { id: 'reusable-kpi-packs', category: 'Service', metric: 'Reusable KPI solution packs', definition: 'Approved packs containing source eligibility, canonical mapping, KPI formulas, role views, acceptance tests, and delivery effort model.', target: '2 by Q2, 3 by Q3, 4 by Q4', owner: 'Solutions + Platform', cadence: 'Monthly', source: 'Service catalog + versioned delivery pack', action: 'Convert Customer Zero learning into the first reusable pack.' },
  { id: 'organization-funnel', category: 'Commercial', metric: 'Organization funnel', definition: 'New first meetings → qualified opportunities → supported evaluations → signed Organization agreements.', target: '96 → 48 → 24 → 6 in 2027', owner: 'Founder + GTM', cadence: 'Weekly', source: 'CRM stage history + signed agreement', action: 'Enforce stage definitions, exit evidence, owner, and next date.' },
  { id: 'organization-win-rate', category: 'Commercial', metric: 'Evaluation-to-Organization win rate', definition: 'New Organization agreements ÷ supported evaluations reaching a decision in the same analyzed cohort.', target: '25% annual plan; 6 agreements from 24 evaluations', owner: 'Founder + GTM', cadence: 'Monthly by cohort', source: 'CRM + evaluation decision record', action: 'Record won, lost, deferred, and unresolved decisions separately.' },
  { id: 'customer-mix', category: 'Commercial', metric: 'Paying customer mix', definition: 'Ending paying accounts by User Pro, Team, and Organization offer; free accounts and unsigned opportunities excluded.', target: '120 User Pro / 60 Team / 6 Organization at Q4 exit', owner: 'Founder + GTM + Finance', cadence: 'Monthly', source: 'Billing + entitlement + signed agreements', action: 'Reconcile account counts before reporting conversion or ARR.' },
  { id: 'exit-arr', category: 'Financial', metric: 'Exit ARR / MRR', definition: 'Annualized recurring subscription run-rate at period end; MRR is exit ARR ÷ 12. Services and one-time fees are excluded.', target: '$423,888 ARR / $35,324 MRR at Q4 exit', owner: 'Founder + Finance', cadence: 'Monthly close', source: 'Billing ledger + signed agreements + entitlement', action: 'Publish the quarterly ARR bridge, including expansion and annual-discount effects.' },
  { id: 'blended-gross-margin', category: 'Financial', metric: 'Blended gross margin', definition: '(Revenue − hosting − directly attributable delivery and support cost) ÷ revenue.', target: 'Proposed ≥65% by Q4; baseline before external scale', owner: 'Finance + Solutions', cadence: 'Monthly close', source: 'Ledger + hosting + delivery hours + support cost', action: 'Capture direct cost on the first four engagements before treating this target as measured.' },
  { id: 'cac-payback', category: 'Financial', metric: 'CAC payback period', definition: 'Fully loaded acquisition cost for a new-customer cohort ÷ that cohort’s monthly gross profit from new recurring revenue.', target: 'Proposed ≤12 months before accelerated acquisition spend', owner: 'Finance + GTM', cadence: 'Monthly by cohort', source: 'Fully loaded spend + billing + gross-margin ledger', action: 'Baseline CAC and gross profit before releasing the $180k envelope.' },
  { id: 'net-revenue-retention', category: 'Financial', metric: 'Net revenue retention', definition: '(Starting cohort MRR + expansion − contraction − churn) ÷ starting cohort MRR.', target: 'Proposed ≥100% on eligible Q4 cohorts; no current baseline', owner: 'Finance + Customer Success', cadence: 'Monthly by eligible cohort', source: 'Cohort billing ledger', action: 'Start cohort measurement now; do not estimate NRR without eligible history.' },
  { id: 'non-payroll-spend', category: 'Financial', metric: 'Non-payroll spend envelope', definition: 'Actual and committed non-payroll spend against the approved tranche and six-month ceiling.', target: '$30k first tranche; $90k base; $180k only after scale approval', owner: 'Founder + Finance', cadence: 'Weekly commitments; monthly close', source: 'Ledger + purchase commitments', action: 'Attach every budget release to the relevant evidence gate.' },
  { id: 'billing-reconciliation', category: 'Financial', metric: 'Billing and entitlement reconciliation', definition: 'Paid accounts reconciled to contract, entitlement, invoice, and collection status ÷ all paid accounts.', target: '100% monthly; zero unexplained differences', owner: 'Finance + Platform Operations', cadence: 'Monthly close', source: 'Billing + CRM + entitlement ledger', action: 'Implement the reconciliation register before paid self-serve opens.' },
  { id: 'governed-execution-evidence', category: 'Platform', metric: 'Governed execution evidence coverage', definition: 'Consequential executions with linked proposal, human approval, independent provider readback, and reconciliation ÷ all consequential executions.', target: '100%; zero unverified success claims', owner: 'Platform + Security', cadence: 'Every release; weekly exceptions', source: 'Proposal + approval + execution + readback logs', action: 'Close production identity, tenant OAuth, and independent readback evidence gates.' },
  { id: 'release-and-claim-control', category: 'Platform', metric: 'Release and claim control', definition: 'Public claims linked to current dated evidence; open critical identity, tenant-isolation, and authorization blockers.', target: '100% claims evidenced; zero critical blockers at external release', owner: 'Engineering + Security + Marketing', cadence: 'Every release and campaign', source: 'Claim matrix + release manifest + exception register', action: 'Issue the claim matrix and disposition all eight launch gates.' },
]

export const financialTargets = [
  { label: '2027 exit ARR', value: '$423,888', note: 'Recurring run-rate · not recognized revenue' },
  { label: '2027 exit MRR', value: '$35,324', note: 'Exit ARR ÷ 12' },
  { label: 'User Pro ARR', value: '$27,360', note: '120 × $19 × 12 · 6.45% of plan' },
  { label: 'Team ARR', value: '$179,280', note: '60 × $249 × 12 · 42.29% of plan' },
  { label: 'Organization ARR', value: '$217,248', note: 'Residual plan mix · 51.26% · $36,208 average per agreement' },
  { label: 'Base non-payroll ceiling', value: '$90k', note: 'Six months · $30k first tranche · $180k gated' },
]

export const quarterlyOperatingPlan = [
  { quarter: 'Q1', meetings: 16, qualified: 8, evaluations: 4, newOrganization: 0, pro: 16, team: 5, organization: 0, arr: '$24,648', actions: ['Close pricing, claim, and service-offer decisions', 'Run Customer Zero and the first four evaluations', 'Instrument activation, delivery cost, CAC, and the ARR bridge'] },
  { quarter: 'Q2', meetings: 24, qualified: 12, evaluations: 6, newOrganization: 1, pro: 40, team: 20, organization: 1, arr: '$118,120', actions: ['Convert the first Organization agreement', 'Open the Team motion only after activation and billing gates', 'Publish two reusable KPI packs and review delivery margin'] },
  { quarter: 'Q3', meetings: 24, qualified: 12, evaluations: 6, newOrganization: 2, pro: 64, team: 40, organization: 3, arr: '$257,592', actions: ['Add two Organization agreements and improve activation', 'Reach three reusable KPI packs and shorter time-to-value', 'Review NRR, CAC payback, and gross margin before added spend'] },
  { quarter: 'Q4', meetings: 32, qualified: 16, evaluations: 8, newOrganization: 3, pro: 120, team: 60, organization: 6, arr: '$423,888', actions: ['Reach 120 User Pro, 60 Team, and 6 Organization accounts', 'Reach four KPI packs and ≥80% verified-active paid accounts', 'Reforecast 2028 using actual cohort economics and delivery capacity'] },
]

export const organizationActions = [
  { phase: 'Weeks 01–02', title: 'Decide the canon and instrument the business', owner: 'Founder + Finance + Product', status: 'decision' as WorkStatus, actions: [
    'Resolve public pricing policy, claim ownership, evaluation scope, and acceptance authority.',
    'Publish a KPI dictionary with formula, owner, source, cadence, cohort rule, and evidence requirement for every metric.',
    'Create the ARR bridge and baseline non-payroll spend, direct delivery cost, and acquisition spend.',
    'Define separate events for discovery, OAuth, installation, activation, KPI consumption, proposal, approval, execution, readback, reconciliation, and billing.',
  ], evidence: 'Decision log · KPI dictionary · ARR bridge · event and cost taxonomy' },
  { phase: 'Weeks 03–04', title: 'Package the repeatable integration offer', owner: 'Founder + Solutions + Platform', status: 'planned' as WorkStatus, actions: [
    'Finalize the Integration & KPI Assessment: source eligibility, participant roles, KPI contract, acceptance test, delivery owner, and conversion path.',
    'Build reusable canonical-mapping, KPI-formula, role-view, readback, and delivery-effort templates.',
    'Run internal delivery dry runs and record effort, failure modes, support needs, and direct cost.',
    'Qualify opportunities only where an operational owner and feasible source-access path exist.',
  ], evidence: 'Approved service charter · delivery playbook · cost sheet · qualification checklist' },
  { phase: 'Weeks 05–06', title: 'Run Customer Zero and establish baselines', owner: 'Platform + Solutions + Security', status: 'evidence' as WorkStatus, actions: [
    'Authorize tenant-owned source access and complete an approved KPI contract.',
    'Deliver the KPI in Workbench or the customer frontend and capture independent provider readback.',
    'Exercise proposal, human approval, execution, reconciliation, and exception paths without collapsing their states.',
    'Measure activation, time to first verified KPI, delivery hours, direct cost, failures, and support effort.',
  ], evidence: 'Dated release pack · activation trace · KPI lineage · provider readback · delivery-cost baseline' },
  { phase: 'Weeks 07–08', title: 'Prove external evaluations and close blockers', owner: 'Founder + Solutions + Engineering', status: 'planned' as WorkStatus, actions: [
    'Run qualified Account Success and Technical Account Success evaluations against the approved charter.',
    'Review source readiness, activation, KPI use, objections, acceptance, and subscription decisions weekly.',
    'Close critical identity, tenant-isolation, authorization, onboarding, and reconciliation blockers before expanding access.',
    'Convert repeatable delivery steps into the first KPI solution packs.',
  ], evidence: 'Cohort activation · acceptance records · decision log · blocker burndown · reusable packs' },
  { phase: 'Weeks 09–10', title: 'Publish supported proof and generate qualified demand', owner: 'Founder + GTM + Marketing', status: 'planned' as WorkStatus, actions: [
    'Publish only claims and customer evidence approved in the current claim matrix.',
    'Run founder-led outreach and practical integration/KPI content against the ideal customer profile.',
    'Track first meetings, qualification, evaluation entry, source access, activation, and decision as separate funnel states.',
    'Open paid self-serve only after activation, entitlement, billing reconciliation, and support gates pass.',
  ], evidence: 'Claim-compliant campaign · CRM stage history · attribution · activation and billing gate review' },
  { phase: 'Weeks 11–12', title: 'Convert, reconcile, and decide whether to scale', owner: 'Founder + Finance + Product', status: 'planned' as WorkStatus, actions: [
    'Convert accepted evaluations into the appropriate Team or Organization agreement and reconcile entitlement to billing.',
    'Calculate actual gross margin, CAC payback, cohort retention where eligible, support burden, and delivery capacity.',
    'Review the quarterly target bridge and record corrective actions for missed activation, conversion, or margin.',
    'Release, hold, or reduce the next spend tranche based on evidence; do not infer readiness from revenue or API success alone.',
  ], evidence: 'Signed agreements · reconciliation register · unit-economics review · scale / hold decision' },
]

export const operatingCadence = [
  { cadence: 'Daily during release', forum: 'Blocker and exception review', owner: 'Platform + Security', input: 'Critical blockers, authorization failures, execution exceptions, provider readback gaps', decision: 'Unblock, contain, or hold release' },
  { cadence: 'Weekly', forum: 'Customer value and delivery review', owner: 'Founder + Solutions + Product', input: 'Activation, time to verified KPI, acceptance, delivery hours, support issues', decision: 'Correct scope, remove friction, or stop an unqualified evaluation' },
  { cadence: 'Weekly', forum: 'Funnel and cash commitment review', owner: 'Founder + GTM + Finance', input: 'Stage conversion, next actions, spend commitments, invoices, collection status', decision: 'Continue, correct, or hold acquisition and commitments' },
  { cadence: 'Monthly close', forum: 'Evidence and financial close', owner: 'Finance + Engineering + Marketing', input: 'ARR bridge, gross margin, CAC payback, eligible NRR, claim matrix, release evidence', decision: 'Update claims, reconcile accounts, release or hold the next tranche' },
  { cadence: 'Quarterly', forum: 'Operating reforecast', owner: 'Founder + functional owners', input: 'Customer cohorts, retention, unit economics, delivery capacity, platform evidence', decision: 'Reset targets, quarterly pacing, service scope, and budget envelope' },
]
