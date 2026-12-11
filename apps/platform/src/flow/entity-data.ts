export type EntityRelationship = {
  id: string
  type: string
  targetId: string
  targetName: string
  state: string
  evidence: string
}

export type EntitySource = {
  id: string
  provider: string
  record: string
  observed: string
  checksum: string
  scope: string
  fields: string
}

export type EntityRecord = {
  id: string
  type: string
  name: string
  owner: string
  version: string
  state: string
  summary: string
  attributes: [string, string][]
  kpis: { label: string; value: string; window: string }[]
  relationships: EntityRelationship[]
  sources: EntitySource[]
  timeline: { id: string; title: string; detail: string; at: string; state: string }[]
}

export const entityRecords: EntityRecord[] = [
  {
    id: 'bor_account_0184',
    type: 'Account',
    name: 'Northwind Systems',
    owner: 'Maya Thomas',
    version: 'v14',
    state: 'Reconciled sample',
    summary: 'Enterprise product account with renewal risk, executive commitments, and independently matched sample evidence across CRM and living knowledge.',
    attributes: [['Industry', 'Technology & Software'], ['Region', 'North America'], ['Success owner', 'Maya Thomas'], ['Renewal date', '2027-02-15'], ['Context revision', '14'], ['Data classification', 'Workspace confidential']],
    kpis: [{ label: 'Gross revenue retention', value: '92% sample', window: 'Trailing 30 days · CRM sample' }, { label: 'Executive adoption', value: '74% sample', window: 'Current quarter · engagement sample' }, { label: 'Open commitments', value: '3 sample', window: 'Current workspace · work registry' }],
    relationships: [
      { id: 'rel-184-decision', type: 'Governed by decision', targetId: 'bor_decision_0312', targetName: 'Platform boundary', state: 'Active sample', evidence: 'Decision v3 · One Access sample' },
      { id: 'rel-184-work', type: 'Worked in session', targetId: 'wrk_402', targetName: 'HubSpot Sync Audit', state: 'Awaiting approval', evidence: 'Work WRK-402 · revision 14' },
      { id: 'rel-184-note', type: 'Described by knowledge', targetId: 'note-184', targetName: 'Enterprise Renewal Playbook', state: 'Current sample', evidence: 'Living Note v12 · 7 citations' },
    ],
    sources: [
      { id: 'src-sf-184', provider: 'Salesforce', record: 'Account 0018A00042', observed: 'Sample · 4 minutes ago', checksum: 'sha256:0f82…a184', scope: 'Organization read', fields: 'Name · owner · renewal · region' },
      { id: 'src-kb-184', provider: 'Living Knowledge', record: 'note-184@12', observed: 'Sample · 6 minutes ago', checksum: 'sha256:7c11…b912', scope: 'Workspace read', fields: 'Stakeholders · risks · commitments' },
      { id: 'src-gong-184', provider: 'Gong', record: 'Call 14:22 · Q3 review', observed: 'Sample · yesterday', checksum: 'sha256:91ab…c022', scope: 'Assigned team read', fields: 'Executive sponsor · renewal concern' },
    ],
    timeline: [
      { id: 'evt-184-3', title: 'Independent readback matched', detail: 'CRM receipt and Fabric version v14 agree on the sampled account fields.', at: 'Sample · 4m ago', state: 'Reconciled sample' },
      { id: 'evt-184-2', title: 'Renewal risk evidence linked', detail: 'Two source observations were attached without changing the canonical record.', at: 'Sample · 38m ago', state: 'Evidence added' },
      { id: 'evt-184-1', title: 'Executive sponsor review committed', detail: 'Maya Thomas owns the next review with the account team.', at: 'Sample · yesterday', state: 'Commitment open' },
    ],
  },
  {
    id: 'bor_decision_0312',
    type: 'Decision',
    name: 'Platform boundary',
    owner: 'Nirmal Prince',
    version: 'v3',
    state: 'Approved sample',
    summary: 'Approved architectural decision preserving the separation between the Platform, optional consumption experiences, and governed execution.',
    attributes: [['Decision owner', 'Nirmal Prince'], ['Status', 'Approved sample'], ['Review group', 'Architecture review'], ['Context revision', '12'], ['Supersedes', 'v2'], ['Evidence class', 'One Access decision record']],
    kpis: [{ label: 'Linked evidence', value: '6 sample', window: 'Current revision · evidence registry' }, { label: 'Open reviews', value: '0 sample', window: 'Current revision · approval registry' }, { label: 'Impacted records', value: '4 sample', window: 'Current workspace · relationship graph' }],
    relationships: [{ id: 'rel-312-account', type: 'Applies to account', targetId: 'bor_account_0184', targetName: 'Northwind Systems', state: 'Active sample', evidence: 'Account v14 · relationship receipt' }, { id: 'rel-312-work', type: 'Implemented by work', targetId: 'wrk_402', targetName: 'HubSpot Sync Audit', state: 'In progress sample', evidence: 'Work WRK-402' }],
    sources: [{ id: 'src-access-312', provider: 'One Access', record: 'DEC-0312@3', observed: 'Sample · 2 hours ago', checksum: 'sha256:6bd1…d312', scope: 'Organization read', fields: 'Decision · approver · rationale' }, { id: 'src-note-312', provider: 'Living Knowledge', record: 'note-176@8', observed: 'Sample · yesterday', checksum: 'sha256:22a0…e176', scope: 'Workspace read', fields: 'Architecture constraints · review notes' }],
    timeline: [{ id: 'evt-312-2', title: 'Decision approved', detail: 'The architecture review closed with an approved sample decision.', at: 'Sample · 2h ago', state: 'Approved sample' }, { id: 'evt-312-1', title: 'Revision v3 prepared', detail: 'Evidence and impact analysis were attached for review.', at: 'Sample · yesterday', state: 'Reviewed sample' }],
  },
  {
    id: 'wrk_402',
    type: 'Work item',
    name: 'HubSpot Sync Audit',
    owner: 'Priya Nair',
    version: 'v8',
    state: 'Awaiting approval',
    summary: 'Governed work item connecting the stale webhook proposal, account impact, and execution evidence required before any binding change.',
    attributes: [['Work class', 'Connector audit'], ['Owner', 'Priya Nair'], ['Correlation', 'corr_8f2a_184'], ['Context revision', '14'], ['Target capability', 'connector.binding.suspend'], ['Execution', 'Not dispatched']],
    kpis: [{ label: 'Evidence checks', value: '5 / 6 sample', window: 'Current plan · evidence registry' }, { label: 'Provider writes', value: '0 sample', window: 'Current plan · execution registry' }, { label: 'Readback', value: 'Not observed', window: 'Current plan · provider observation' }],
    relationships: [{ id: 'rel-402-account', type: 'Impacts account', targetId: 'bor_account_0184', targetName: 'Northwind Systems', state: 'Impact sample', evidence: 'Impact summary v2' }, { id: 'rel-402-decision', type: 'Follows decision', targetId: 'bor_decision_0312', targetName: 'Platform boundary', state: 'Approved sample', evidence: 'Decision v3' }],
    sources: [{ id: 'src-plan-402', provider: 'Governance', record: 'prop-184@1', observed: 'Sample · 18 minutes ago', checksum: 'sha256:8f3a…91c2', scope: 'Approver read', fields: 'Plan · impact · rollback' }, { id: 'src-hub-402', provider: 'HubSpot', record: 'Webhook binding 42', observed: 'Not observed', checksum: 'Not available', scope: 'No write grant', fields: 'Delivery history required' }],
    timeline: [{ id: 'evt-402-2', title: 'Approval requested', detail: 'A frozen sample plan awaits an authorized human decision.', at: 'Sample · 18m ago', state: 'Awaiting approval' }, { id: 'evt-402-1', title: 'Stale binding evidence collected', detail: 'The proposal was prepared without suspending or modifying the binding.', at: 'Sample · 1h ago', state: 'Proposal only' }],
  },
]
