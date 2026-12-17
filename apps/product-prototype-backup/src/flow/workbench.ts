import type { OnboardingInput } from '../../contracts/platform'

export type WorkbenchView = {
  domainId: string
  domainLabel: string
  title: string
  description: string
  metric: string
  sample: [string, string, string][]
  nextModule: string
}
export type WorkbenchProjection = {
  eyebrow: string
  title: string
  description: string
  domains: string[]
  views: WorkbenchView[]
}

export const roleDefaults: Record<string, Pick<OnboardingInput, 'operatingProfile' | 'focus'>> = {
  'Founder / Executive': { operatingProfile: 'Business Operations', focus: 'Executive & Strategy' },
  'CTO / Integration Architect': { operatingProfile: 'Platform Engineering', focus: 'Integrations & MCP' },
  'Platform Administrator': { operatingProfile: 'Platform Engineering', focus: 'Platform Control Plane' },
  'Customer Success Manager': { operatingProfile: 'Customer Success', focus: 'Agentic AI' },
  Developer: { operatingProfile: 'Platform Engineering', focus: 'Integrations & MCP' },
  'Team Member': { operatingProfile: 'Business Operations', focus: 'Agentic AI' },
}

const view = (domainId: string, domainLabel: string, title: string, description: string, metric: string, sample: [string, string, string][], nextModule: string): WorkbenchView => ({ domainId, domainLabel, title, description, metric, sample, nextModule })

export const domainViews: Record<string, WorkbenchView[]> = {
  founder: [
    view('founder', 'Founder', 'Company pulse', 'Cross-functional signals and material changes.', '6 signals', [['Gross revenue retention', '95% target', 'On track'], ['Customer adoption', '80% target', 'Watch'], ['Strategic priorities', '8 active', '2 need review']], 'readiness'),
    view('founder', 'Founder', 'Decision register', 'Strategic choices with context and outcomes.', '28 decisions', [['Platform boundary', 'Owner: Nirmal', 'Recorded'], ['Enterprise entry motion', 'Owner: Leadership', 'In review'], ['FY27 operating plan', 'Owner: Founder', 'Current']], 'fabric'),
    view('founder', 'Founder', 'Operating plan', 'Goals, owners, milestones, and dependencies.', '8 priorities', [['Continuity platform', 'Owner: Nirmal', 'On track'], ['Enterprise motion', 'Owner: Revenue leads', 'Review'], ['Leadership hiring', 'Owner: People Ops', 'Watch']], 'memory'),
  ],
  sales: [
    view('sales', 'Sales', 'Deal room', 'Stakeholders, communication, evidence, and actions.', '32 deals', [['Acme enterprise expansion', 'Commit', 'Maya Thomas'], ['Northwind renewal', 'At risk', 'Arjun Rao'], ['Nexify new business', 'Best case', 'Maya Thomas']], 'memory'),
    view('sales', 'Sales', 'Pipeline inspection', 'Momentum, coverage, risk, and forecast movement.', 'Live view', [['Commit accuracy', '84%', '+4.1%'], ['Stalled deals', '5', 'Action needed'], ['Meetings booked', '18 this week', 'On track']], 'usage'),
    view('sales', 'Sales', 'Stakeholder map', 'Buying committee relationships and engagement.', '86 people', [['Nora Ellis', 'Executive sponsor', 'Changed'], ['Priya Shah', 'Technical champion', 'Engaged'], ['Maya Thomas', 'Commercial owner', 'Follow-up']], 'memory'),
  ],
  cs: [
    view('cs', 'Customer Success', 'Customer 360', 'Outcomes, engagement, people, and success plans.', '41 customers', [['Northwind Systems', 'At risk', 'Executive review'], ['Acme Corp', 'Healthy', 'Current'], ['Boxline Industries', 'Watch', 'Follow-up']], 'memory'),
    view('cs', 'Customer Success', 'Lifecycle', 'Onboarding, adoption, value, renewal, and advocacy.', '5 stages', [['Onboarding', '9 accounts', '2 blocked'], ['Adoption', '26 outcomes', '8 achieved'], ['Renewal', '12 accounts', '4 due soon']], 'checkpoints'),
    view('cs', 'Customer Success', 'Success plans', 'Customer goals, milestones, and mutual commitments.', '41 plans', [['Acme success plan', '92% current', 'On track'], ['Northwind success plan', 'At risk', 'Review'], ['Nexify success plan', 'Current', 'Healthy']], 'twin'),
  ],
  marketing: [
    view('marketing', 'Marketing', 'Campaign command', 'Briefs, assets, channels, timeline, and results.', '11 campaigns', [['Enterprise continuity', 'In review', 'Leena Mathew'], ['Customer evidence series', 'On track', 'Sam Wilson'], ['Partner launch', 'Draft', 'Leena Mathew']], 'memory'),
    view('marketing', 'Marketing', 'Content operations', 'Production, review, approvals, and distribution.', '28 assets', [['Product narrative', 'In review', '2 approvals'], ['Customer story', 'On track', 'Scheduled'], ['Executive deck', 'Current', 'Published']], 'approvals'),
    view('marketing', 'Marketing', 'Audience intelligence', 'Segments, signals, and engagement context.', '14 segments', [['Enterprise buyers', '24 signals', '6 new'], ['Customer advocates', '9 signals', '3 new'], ['Partner audience', '68% shared pipeline', '+5.2%']], 'usage'),
  ],
  finance: [
    view('finance', 'Finance', 'Financial overview', 'Plan, actuals, forecast, and material movements.', 'Live view', [['Close readiness', '94%', 'On schedule'], ['Forecast updates', '12 this month', 'Current'], ['Budget exceptions', '3', '1 new']], 'usage'),
    view('finance', 'Finance', 'Spend control', 'Commitments, approvals, exceptions, and vendors.', '23 reviews', [['Cloud infrastructure plan', 'Watch', '2 hr ago'], ['Vendor renewal batch', 'On track', 'Kavya Iyer'], ['Q4 operating forecast', 'In review', 'Current']], 'approvals'),
    view('finance', 'Finance', 'Close workspace', 'Checklist, ownership, evidence, and sign-off.', '94% ready', [['Revenue reconciliation', 'Complete', 'Verified'], ['Vendor accruals', 'In review', 'Owner assigned'], ['Executive sign-off', 'Pending', 'Friday']], 'evidence'),
  ],
  operations: [
    view('operations', 'Operations', 'Operations control', 'Processes, queues, service levels, and exceptions.', 'Live view', [['Process health', '96%', 'Stable'], ['Open exceptions', '7', '3 unassigned'], ['SLA attainment', '97%', '+0.8%']], 'observability'),
    view('operations', 'Operations', 'Capacity planning', 'Demand, allocation, and upcoming constraints.', '8 teams', [['Customer handoff', 'Healthy', 'Anita George'], ['Vendor onboarding', 'Watch', 'Rohan Das'], ['Access provisioning', 'At risk', 'Anita George']], 'usage'),
    view('operations', 'Operations', 'Process library', 'Owners, procedures, controls, and improvements.', '36 processes', [['Customer handoff', 'Current', 'Healthy'], ['Vendor onboarding', 'Watch', 'Review'], ['Access provisioning', 'Exception', 'Owner needed']], 'memory'),
  ],
  product: [
    view('product', 'Product', 'Product portfolio', 'Bets, outcomes, confidence, and dependencies.', '9 bets', [['Continuity timeline', 'On track', 'Ishaan Kapoor'], ['Host workspace bridge', 'Discovery', 'Sara John'], ['Mobile work queue', 'Watch', 'Ishaan Kapoor']], 'memory'),
    view('product', 'Product', 'Discovery evidence', 'Customer signals linked to opportunities and ideas.', '31 signals', [['Role-based Workbench', 'Evidence changed', 'Review'], ['Host continuity', '8 new signals', 'Discovery'], ['Canvas mode', 'Validated', 'Current']], 'memory'),
    view('product', 'Product', 'Roadmap', 'Sequencing, milestones, and delivery confidence.', '3 horizons', [['Now', 'Flow-first Platform', '88% confidence'], ['Next', 'Role projections', 'Validated'], ['Later', 'Host expansion', 'Discovery']], 'deployment'),
  ],
  engineering: [
    view('engineering', 'Engineering', 'Engineering overview', 'Flow, reliability, ownership, and active risks.', 'Live view', [['Delivery flow', '91%', '+3%'], ['Open incidents', '2', '0 critical'], ['Service health', '99.97%', '30 days']], 'observability'),
    view('engineering', 'Engineering', 'Service catalog', 'Health, dependencies, runbooks, and owners.', '24 services', [['Workspace routing', 'Healthy', 'Platform team'], ['Memory ingestion', 'Watch', 'Data team'], ['Connector runtime', 'Pending approval', 'Platform team']], 'services'),
    view('engineering', 'Engineering', 'Decision records', 'Architecture context, options, and consequences.', '47 records', [['Platform boundary', 'Accepted', 'Current'], ['One Auth custody', 'Accepted', 'Current'], ['Connector runtime v2.4', 'Pending approval', 'Review']], 'fabric'),
  ],
  'account-success': [
    view('account-success', 'Account Success', 'Account 360', 'Relationships, activity, commercial context, and open commitments.', '48 accounts', [['Northwind Systems', 'At risk', '38 min ago'], ['Acme Corp', 'Healthy', '12 min ago'], ['Boxline Industries', 'Watch', '2 hr ago']], 'memory'),
    view('account-success', 'Account Success', 'Renewal risk', 'Upcoming renewals ranked by health and unresolved signals.', '12 renewals', [['Northwind renewal', 'At risk', 'Thursday'], ['Acme renewal', 'Healthy', 'Next month'], ['Nexify renewal', 'Best case', 'Next quarter']], 'twin'),
    view('account-success', 'Account Success', 'Onboarding', 'Implementation progress, milestones, and blocked accounts.', '9 accounts', [['Acme onboarding', '92% current', 'On track'], ['Northwind onboarding', 'At risk', 'Blocked'], ['Boxline onboarding', 'Current', 'Healthy']], 'activation'),
    view('account-success', 'Account Success', 'Executive briefing', 'A concise account narrative prepared for leadership.', '6 briefings', [['Northwind QBR', 'Risk increased', 'Review'], ['Acme QBR', 'Healthy', 'Current'], ['Boxline QBR', 'Watch', 'Prepare']], 'memory'),
  ],
  'technical-account-success': [
    view('technical-account-success', 'Technical Account Success', 'Technical Account 360', 'Architecture, usage, support, and account commitments.', '32 accounts', [['Acme API migration', 'On track', 'Priya Shah'], ['Northwind SSO', 'At risk', 'Devika Nair'], ['Boxline data sync', 'Watch', 'Priya Shah']], 'memory'),
    view('technical-account-success', 'Technical Account Success', 'Integration health', 'Sync status, errors, and certification requirements.', '64 integrations', [['Salesforce', 'Verified', 'Observed'], ['HubSpot', 'Awaiting readback', 'Action required'], ['Slack', 'Not granted', 'Consent required']], 'activation'),
    view('technical-account-success', 'Technical Account Success', 'Architecture reviews', 'Scheduled reviews, findings, and agreed actions.', '14 reviews', [['Acme architecture', 'On track', '18 min ago'], ['Northwind SSO', 'At risk', '42 min ago'], ['Boxline data sync', 'Watch', '1 hr ago']], 'fabric'),
  ],
  'business-intelligence': [
    view('business-intelligence', 'Business Intelligence', 'Metric catalog', 'Definitions, ownership, lineage, and certification.', '128 metrics', [['Account health score', 'Certified', 'BI team'], ['Expansion analysis', 'In review', 'Neha Singh'], ['Weekly operating brief', 'Published', 'BI team']], 'usage'),
    view('business-intelligence', 'Business Intelligence', 'Analysis library', 'Reusable analyses with business context.', '16 analyses', [['Retention analysis', 'Current', 'Certified'], ['Expansion analysis', 'In review', 'Owner assigned'], ['Adoption analysis', 'Published', 'Current']], 'memory'),
    view('business-intelligence', 'Business Intelligence', 'Operating briefs', 'Decision-ready reporting with evidence links.', '12 briefs', [['Company pulse', 'Current', 'Published'], ['Renewal forecast', 'In review', 'Owner assigned'], ['Weekly operating brief', 'Published', 'Yesterday']], 'memory'),
  ],
  campaigns: [
    view('campaigns', 'Campaigns', 'Campaign calendar', 'Timing, channels, owners, and dependencies.', '12 weeks', [['Continuity launch', 'In review', 'Leena Mathew'], ['Executive roundtable', 'On track', 'Sam Wilson'], ['Customer stories Q4', 'Watch', 'Leena Mathew']], 'memory'),
    view('campaigns', 'Campaigns', 'Launch readiness', 'Briefs, assets, approvals, and activation checks.', '2 launches', [['Enterprise launch', '91% ready', '4 pending'], ['Partner launch', 'On track', 'Scheduled'], ['Customer evidence series', 'Current', 'Published']], 'activation'),
    view('campaigns', 'Campaigns', 'Learning library', 'Outcomes and insights linked to future campaigns.', '34 learnings', [['Enterprise narrative', 'Validated', 'Reusable'], ['Executive roundtable', 'On track', 'Current'], ['Partner launch', 'Learning captured', 'Current']], 'memory'),
  ],
  'knowledge-management': [
    view('knowledge-management', 'Knowledge Management', 'Knowledge graph', 'Concepts, sources, owners, and relationships.', '246 articles', [['Account handoff standard', 'Current', 'Operations'], ['Security review guide', 'Review due', 'Security'], ['Continuity glossary', 'Current', 'Knowledge team']], 'memory'),
    view('knowledge-management', 'Knowledge Management', 'Freshness queue', 'Reviews, stale claims, and ownership gaps.', '5 reviews', [['Security review guide', 'Review due', '2 days'], ['Account handoff standard', 'Current', '22 min ago'], ['Continuity glossary', 'Current', 'Yesterday']], 'triage'),
    view('knowledge-management', 'Knowledge Management', 'Source coverage', 'Traceability and missing evidence by topic.', 'Live view', [['Canonical articles', '246', '12 added'], ['Linked sources', '1,842', 'Live index'], ['Knowledge gaps', '9', '3 assigned']], 'evidence'),
  ],
  revops: [
    view('revops', 'Revenue Operations', 'Revenue command', 'Pipeline, forecast, conversion, and exceptions.', 'Live view', [['Forecast confidence', '86%', '+3%'], ['Open pipeline', '32 deals', '8 changed'], ['Process exceptions', '8', '4 new']], 'usage'),
    view('revops', 'Revenue Operations', 'Data quality', 'Completeness, consistency, and remediation.', '8 exceptions', [['Pipeline hygiene', '94%', 'Watch'], ['Data completeness', '94%', '+2%'], ['Routing SLA', '98%', 'Within target']], 'memory'),
    view('revops', 'Revenue Operations', 'GTM processes', 'Routing, handoffs, service levels, and ownership.', '18 processes', [['Lead routing', 'Healthy', 'RevOps team'], ['Customer handoff', 'Current', 'Operations'], ['Forecast review', 'In review', 'RevOps team']], 'services'),
  ],
  support: [
    view('support', 'Support', 'Support queue', 'Prioritized cases with customer and SLA context.', '28 cases', [['CASE-1842 · Sync delay', 'Escalated', 'Devika Nair'], ['CASE-1839 · SSO setup', 'Pending', 'Arjun Rao'], ['CASE-1831 · Usage export', 'On track', 'Devika Nair']], 'memory'),
    view('support', 'Support', 'Escalation room', 'Cross-functional response and decision history.', '4 escalations', [['Sync delay', 'Urgent', '4 min ago'], ['SSO setup', 'Pending', '18 min ago'], ['Usage export', 'On track', '44 min ago']], 'incidents'),
    view('support', 'Support', 'Resolution knowledge', 'Reusable resolutions linked to product signals.', '184 articles', [['Sync troubleshooting', 'Current', 'Verified'], ['SSO setup guide', 'Review due', 'Owner assigned'], ['Usage export guide', 'Current', 'Published']], 'memory'),
  ],
  brandstore: [
    view('brandstore', 'Brand Store', 'Asset library', 'Approved assets with ownership and version history.', '184 assets', [['Product narrative one-pager', 'In review', 'Brand team'], ['Spine Workspace marks', 'Published', 'Design team'], ['Executive deck system', 'Published', 'Design team']], 'memory'),
    view('brandstore', 'Brand Store', 'Guidelines', 'Identity, voice, usage, and examples.', '12 guides', [['Brand voice', 'Current', 'Published'], ['Logo usage', 'Current', 'Published'], ['Executive deck system', 'Current', 'Published']], 'memory'),
    view('brandstore', 'Brand Store', 'Review queue', 'Brand checks, feedback, and publication approval.', '3 reviews', [['Product narrative', 'In review', 'Brand team'], ['Customer story', 'Pending', 'Design team'], ['Executive deck', 'Approved', 'Published']], 'approvals'),
  ],
  'book-of-records': [
    view('book-of-records', 'Book of Records', 'Decision register', 'Decisions with context, evidence, and outcomes.', '312 decisions', [['DEC-0312 · Platform boundary', 'Recorded', 'Nirmal Prince'], ['DEC-0311 · Enterprise entry', 'Recorded', 'Leadership'], ['COM-0084 · Security review', 'In progress', 'Security']], 'fabric'),
    view('book-of-records', 'Book of Records', 'Commitments', 'Promises, owners, dates, and completion evidence.', '24 open', [['Security review', 'In progress', '3 hr ago'], ['Renewal narrative', 'Owner: Maya', 'Thursday'], ['Platform rollout', 'Pending approval', 'Current']], 'approvals'),
    view('book-of-records', 'Book of Records', 'Institutional timeline', 'A traceable record of organizational change.', 'All time', [['Platform boundary', 'Recorded', '1 hr ago'], ['Enterprise entry', 'Recorded', 'Yesterday'], ['Security review', 'In progress', '3 hr ago']], 'audit'),
  ],
  ops: [
    view('ops', 'Ops', 'Operations queue', 'Requests ranked by urgency, impact, and ownership.', '22 requests', [['REQ-2048 · Workspace access', 'Triaged', 'IT Ops'], ['REQ-2044 · Vendor review', 'Waiting', 'Business Ops'], ['REQ-2039 · Data export', 'In progress', 'Data Ops']], 'inbox'),
    view('ops', 'Ops', 'Daily control', 'Today’s commitments, blockers, and handoffs.', 'Live view', [['Due today', '9', '3 high priority'], ['Open requests', '22', '6 untriaged'], ['Completed this week', '47', '+12%']], 'readiness'),
    view('ops', 'Ops', 'Request catalog', 'Standard requests, routing, and service levels.', '18 request types', [['Workspace access', 'Triaged', 'IT Ops'], ['Vendor review', 'Waiting', 'Business Ops'], ['Data export', 'In progress', 'Data Ops']], 'access'),
  ],
}

const allDomains = Object.keys(domainViews)
export const roleDomains: Record<string, string[]> = {
  'Founder / Executive': allDomains,
  'CTO / Integration Architect': ['engineering', 'technical-account-success', 'operations', 'business-intelligence', 'ops'],
  'Platform Administrator': ['ops', 'knowledge-management', 'book-of-records', 'business-intelligence'],
  'Customer Success Manager': ['account-success', 'cs', 'support', 'sales'],
  Developer: ['engineering', 'product', 'operations', 'business-intelligence'],
  'Team Member': ['ops', 'cs'],
}

export function getWorkbenchProjection(role: string): WorkbenchProjection {
  const domains = roleDomains[role] || roleDomains['Team Member']
  const views = domains.flatMap(domain => domainViews[domain] || [])
  const primary = domainViews[domains[0]]?.[0]
  return {
    eyebrow: primary ? `${primary.domainLabel} · Role-authorized domains` : 'Role-authorized domains',
    title: primary ? primary.title : 'Assigned work',
    description: `Views selected from the existing domain Workbench registry for ${role}. Each domain keeps its own operational objects and projections; onboarding controls which are authorized.`,
    domains,
    views,
  }
}
