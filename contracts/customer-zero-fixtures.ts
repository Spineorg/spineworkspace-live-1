import { customerZeroSchemaVersion, customerZeroTenantId, customerZeroWorkspaceId } from './customer-zero-blueprint'
import type { CanonicalRecord } from './customer-zero'

const observedAt = '2026-12-10T12:00:00.000Z'
const restricted = new Set(['invoice', 'payment', 'expense', 'revenue', 'subscription', 'commercial-subscription', 'usage', 'membership'])
const accountNames = [
  'Acme Technologies', 'Northwind Systems', 'Boxline Industries', 'Nexify Labs', 'Aster Cloud',
  'Bluepeak Analytics', 'Cedarworks', 'Delta Grid', 'Everstack', 'Falcon Digital',
  'Granite Operations', 'Helix Software', 'Ionosphere AI', 'Juniper Systems', 'Kite Logistics',
  'Lumina Health', 'Meridian Retail', 'Nimbus Financial', 'Orbit Manufacturing', 'Pinnacle Energy',
  'Quartz Education', 'Riverstone Media', 'Solace Travel', 'Terra Mobility', 'Unity Services',
]
const industries = ['Technology', 'Manufacturing', 'Financial Services', 'Healthcare', 'Retail', 'Logistics']
const owners = ['Maya Thomas', 'Arjun Rao', 'Priya Shah', 'Devika Nair', 'Leena Mathew']
const stages = ['Discovery', 'Qualified', 'Evaluation', 'Contract review', 'Closed won']
const accountId = (index: number) => index === 0 ? 'acc-acme' : `acc-${String(index + 1).padStart(3, '0')}`
const pad = (value: number, length = 3) => String(value).padStart(length, '0')

export function createCustomerZeroRecords(): CanonicalRecord[] {
  const records: CanonicalRecord[] = []
  const sequences = new Map<string, number>()
  const add = (entityType: string, providerId: string, payload: Record<string, unknown>, linkedAccountId?: string, canonicalId?: string) => {
    const sequence = (sequences.get(entityType) ?? 0) + 1
    sequences.set(entityType, sequence)
    const canonical = canonicalId ?? `can-${entityType}-${pad(sequence, 4)}`
    records.push({
      id: `cz-${entityType}-${pad(sequence, 4)}`,
      tenantId: customerZeroTenantId,
      workspaceId: customerZeroWorkspaceId,
      schemaVersion: customerZeroSchemaVersion,
      entityType,
      canonicalId: canonical,
      ...(linkedAccountId ? { accountId: linkedAccountId } : {}),
      source: {
        providerId,
        connectionId: `fixture_${providerId}_customer_zero`,
        externalRecordId: `${providerId}-${entityType}-${pad(sequence, 5)}`,
        evidence: 'synthetic_fixture',
        observedAt,
      },
      version: 1,
      syncState: 'fixture_normalized',
      classification: restricted.has(entityType) ? 'Restricted' : 'Workspace confidential',
      payload: { synthetic: true, ...payload },
    })
  }

  accountNames.forEach((name, index) => {
    const id = accountId(index)
    add('account', 'hubspot', { name, industry: industries[index % industries.length], owner: owners[index % owners.length], health: index % 7 === 0 ? 'Watch' : 'Healthy' }, id, id)
    add('customer', 'hubspot', { name, lifecycleStage: index < 15 ? 'Onboarding' : 'Adoption', owner: owners[index % owners.length] }, id)
    add('success-plan', 'hubspot', { name: `${name} success plan`, outcome: 'First verified KPI within 14 days', owner: owners[index % owners.length], status: index % 6 === 0 ? 'Review' : 'Active' }, id)
    add('renewal', 'hubspot', { name: `${name} renewal`, renewalDate: `2027-${pad((index % 12) + 1, 2)}-15`, amount: 24000 + index * 1200, currency: 'USD', risk: index % 7 === 0 ? 'Watch' : 'Low', daysRemaining: 45 + index * 9 }, id)
    add('health-score', 'hubspot', { accountName: name, score: 68 + (index * 7) % 31, trend: index % 6 === 0 ? 'Declining' : 'Stable', calculatedAt: observedAt }, id)
    add('adoption', 'posthog', { accountName: name, feature: index % 2 ? 'Agentic Home' : 'Account 360', activeUsers: 8 + index * 2, weeklyChange: index % 6 === 0 ? -18 : 7 + index % 9, period: '2026-W50' }, id)
    const contractCanonical = `contract-${pad(index + 1)}`
    add('contract', 'zoho-books', { accountName: name, status: 'active_fixture', startDate: '2027-01-01', endDate: '2027-12-31', owner: owners[index % owners.length] }, id, contractCanonical)
    add('subscription', 'razorpay', { accountName: name, contractId: contractCanonical, planKey: index % 5 === 0 ? 'organization' : 'team', status: index === 8 ? 'past_due' : 'active', periodEnd: `2027-${pad((index % 12) + 1, 2)}-01` }, id)
    add('revenue', 'zoho-books', { accountName: name, invoiceId: `invoice-${pad(index + 1, 4)}`, period: '2026-12', recognized: 2400 + index * 180, currency: 'USD' }, id)
    add('commercial-subscription', 'razorpay', { accountName: name, planKey: index % 5 === 0 ? 'organization' : 'team', provider: 'razorpay-fixture', status: index === 8 ? 'past_due' : 'active' }, id)
    add('usage', 'posthog', { accountName: name, metric: 'governed_tool_calls', quantity: 640 + index * 85, included: 1000, percentage: 64 + index % 28, period: '2026-12' }, id)
    for (let contact = 0; contact < 4; contact += 1) {
      const contactCanonical = `can-contact-${pad(index * 4 + contact + 1, 4)}`
      add('contact', 'hubspot', { accountName: name, fullName: `${['Nora Ellis', 'Rahul Menon', 'Sara John', 'Milan Kapoor'][contact]} ${index + 1}`, email: `contact-${index + 1}-${contact + 1}@example.com`, role: ['Executive sponsor', 'Technical champion', 'Commercial owner', 'Operations lead'][contact] }, id, contactCanonical)
      add('stakeholder', 'hubspot', { accountName: name, contactId: contactCanonical, relationship: ['Executive sponsor', 'Technical champion', 'Commercial owner', 'Operations lead'][contact] }, id)
    }
  })

  for (let index = 0; index < 40; index += 1) {
    const linked = accountId(index % 25)
    const leadCanonical = `lead-${pad(index + 1)}`
    const opportunityCanonical = index === 0 ? 'opp-acme-expansion' : `can-opportunity-${pad(index + 1, 4)}`
    add('lead', 'hubspot', { accountName: accountNames[index % 25], source: index % 2 ? 'Paid search' : 'Organic search', status: 'Qualified fixture' }, linked, leadCanonical)
    add('opportunity', 'hubspot', { leadId: leadCanonical, name: `${accountNames[index % 25]} ${index % 3 === 0 ? 'enterprise expansion' : 'workspace evaluation'}`, stage: stages[index % stages.length], amount: 18000 + index * 1750, currency: 'USD', closeDate: `2027-${pad((index % 12) + 1, 2)}-20`, owner: owners[index % owners.length] }, linked, opportunityCanonical)
    add('deal', 'hubspot', { opportunityId: opportunityCanonical, state: stages[index % stages.length], owner: owners[index % owners.length] }, linked)
    add('lead-attribution', index % 2 ? 'google-ads' : 'google-analytics', { accountName: accountNames[index % 25], leadId: leadCanonical, campaignId: `can-campaign-${pad(index % 12 + 1, 4)}`, source: index % 2 ? 'Paid search' : 'Organic search', model: 'Position based' }, linked)
  }

  for (let index = 0; index < 15; index += 1) {
    const linked = accountId(index)
    const projectCanonical = index === 0 ? 'proj-acme-onboarding' : `proj-${pad(index + 1)}`
    add('project', 'linear', { name: `${accountNames[index]} implementation`, status: index % 5 === 0 ? 'At risk' : 'On track', owner: owners[index % owners.length] }, linked, projectCanonical)
    for (let milestone = 0; milestone < 3; milestone += 1) {
      add('milestone', 'linear', { projectId: projectCanonical, name: ['Source authorization', 'KPI activation', 'Acceptance readback'][milestone], dueDate: `2027-01-${pad(10 + milestone * 7, 2)}`, status: index % 5 === 0 && milestone === 1 ? 'delayed' : milestone === 0 ? 'completed' : 'active' }, linked)
    }
    add('release', 'github', { productId: 'can-product-0002', version: `1.${index}.0`, state: index % 6 === 0 ? 'candidate' : 'released', releasedAt: observedAt }, linked)
    add('deployment', index % 2 ? 'cloudflare' : 'circleci', { service: index % 2 ? 'workbench' : 'platform', environment: 'Development', version: `1.${index}.0`, state: index === 7 ? 'failed' : 'succeeded', repositoryId: 'repo-spineworkspace-live', releaseId: `can-release-${pad(index + 1, 4)}` }, linked)
  }

  for (let index = 0; index < 150; index += 1) {
    const linked = accountId(index % 25)
    add('issue', 'linear', { projectId: index === 0 ? 'proj-acme-onboarding' : `proj-${pad(index % 15 + 1)}`, title: `${['Authorize connector scope', 'Validate KPI contract', 'Reconcile provider readback', 'Prepare acceptance evidence', 'Resolve mapping exception'][index % 5]} ${index + 1}`, state: index % 9 === 0 ? 'blocked' : index % 3 === 0 ? 'completed' : 'in_progress', owner: owners[index % owners.length], priority: index % 11 === 0 ? 'urgent' : 'normal' }, linked)
  }

  for (let index = 0; index < 50; index += 1) {
    const linked = accountId(index % 25)
    const ticketCanonical = `ticket-${pad(index + 1, 4)}`
    add('ticket', 'zendesk', { accountName: accountNames[index % 25], subject: `${['Sync delay', 'SSO setup', 'Usage export', 'KPI mapping', 'Connector authorization'][index % 5]} · ${accountNames[index % 25]}`, priority: index === 0 || index % 13 === 0 ? 'urgent' : 'normal', status: index % 4 === 0 ? 'open' : 'pending', owner: owners[index % owners.length] }, linked, ticketCanonical)
    add('sla', 'zendesk', { ticketId: ticketCanonical, firstResponseDue: '2026-12-11T10:00:00.000Z', resolutionDue: '2026-12-12T10:00:00.000Z', attainment: index % 8 === 0 ? 'At risk' : 'Within target' }, linked)
    add('resolution', 'notion', { ticketId: ticketCanonical, summary: 'Validate binding scope, inspect sync journal, and reconcile the provider readback.', state: index % 3 === 0 ? 'verified_fixture' : 'draft' }, linked)
    if (index < 10) add('escalation', 'zendesk', { ticketId: ticketCanonical, severity: index === 0 ? 'critical' : 'high', state: 'active', owner: owners[index % owners.length] }, linked)
  }

  for (let index = 0; index < 30; index += 1) {
    const linked = accountId(index % 25)
    const invoiceCanonical = `invoice-${pad(index + 1, 4)}`
    const failed = index === 8
    add('invoice', 'razorpay', { accountName: accountNames[index % 25], subscriptionId: `can-subscription-${pad(index % 25 + 1, 4)}`, number: `INV-CZ-${pad(index + 1, 4)}`, status: failed ? 'overdue' : index % 4 === 0 ? 'open' : 'paid', amountDue: 2400 + index * 120, currency: 'USD' }, linked, invoiceCanonical)
    add('payment', 'razorpay', { invoiceId: invoiceCanonical, status: failed ? 'failed' : index % 4 === 0 ? 'pending' : 'captured', amount: 2400 + index * 120, currency: 'USD', receivedAt: observedAt }, linked)
  }

  for (let index = 0; index < 4; index += 1) add('vendor', 'zoho-books', { name: ['DigitalOcean', 'Cloudflare', 'Canva', 'Google Workspace'][index], owner: 'Procurement', status: 'Approved fixture' }, undefined, `vendor-${index + 1}`)
  for (let index = 0; index < 20; index += 1) add('expense', 'zoho-books', { vendorId: `vendor-${index % 4 + 1}`, category: 'Operating expense', amount: 120 + index * 34, currency: 'USD', status: index % 5 === 0 ? 'review' : 'approved' })
  for (let index = 0; index < 18; index += 1) add('department', 'spine', { name: ['Sales', 'Customer Success', 'Engineering', 'Marketing', 'Operations', 'Finance'][index % 6], owner: owners[index % owners.length] }, undefined, `department-${index + 1}`)
  for (let index = 0; index < 18; index += 1) add('budget', 'google-sheets', { departmentId: `department-${index + 1}`, period: '2027-Q1', allocated: 20000 + index * 1500, spent: 4000 + index * 730, currency: 'USD' })

  for (let index = 0; index < 120; index += 1) {
    const linked = accountId(index % 25)
    add('email', 'gmail', { accountName: accountNames[index % 25], subject: `${['KPI review', 'Implementation follow-up', 'Renewal preparation', 'Technical escalation'][index % 4]} · ${accountNames[index % 25]}`, occurredAt: `2026-12-${pad(index % 28 + 1, 2)}T09:00:00.000Z`, owner: owners[index % owners.length] }, linked)
  }
  for (let index = 0; index < 60; index += 1) {
    const linked = accountId(index % 25)
    add('meeting', 'google-calendar', { accountName: accountNames[index % 25], title: `${['Executive review', 'Delivery checkpoint', 'Architecture review'][index % 3]} · ${accountNames[index % 25]}`, status: 'completed', occurredAt: `2026-12-${pad(index % 28 + 1, 2)}T11:00:00.000Z`, owner: owners[index % owners.length] }, linked)
    add('commitment', index % 2 ? 'gmail' : 'google-calendar', { accountName: accountNames[index % 25], summary: ['Confirm KPI contract', 'Complete provider readback', 'Review renewal evidence'][index % 3], owner: owners[index % owners.length], dueDate: `2027-01-${pad(index % 28 + 1, 2)}`, status: index % 6 === 0 ? 'overdue' : 'open' }, linked)
  }
  for (let index = 0; index < 20; index += 1) {
    const linked = accountId(index % 25)
    add('conversation', 'slack', { accountName: accountNames[index % 25], channel: '#customer-zero-operations', occurredAt: observedAt, summary: 'Owner aligned on the next verified operational action.' }, linked)
  }

  for (let index = 0; index < 100; index += 1) {
    const linked = accountId(index % 25)
    const provider = index < 60 ? 'notion' : index < 80 ? 'google-drive' : index < 90 ? 'figma' : 'canva'
    add('document', provider, { accountName: accountNames[index % 25], title: `${['Account plan', 'Architecture note', 'KPI contract', 'Executive brief', 'Brand asset'][index % 5]} · ${accountNames[index % 25]} ${index + 1}`, owner: owners[index % owners.length], freshness: index % 9 === 0 ? 'Review due' : 'Current', reviewState: index % 7 === 0 ? 'In review' : 'Approved fixture' }, linked)
  }

  for (let index = 0; index < 25; index += 1) {
    const linked = accountId(index)
    add('objective', 'notion', { title: `${accountNames[index]} verified value objective`, owner: owners[index % owners.length], period: '2027-Q1', status: 'Active fixture' }, linked)
    add('goal', 'notion', { objective: `${accountNames[index]} verified value objective`, title: 'First verified KPI consumed', target: '≤ 14 days', owner: owners[index % owners.length] }, linked)
    add('decision', 'notion', { accountName: accountNames[index], title: `${accountNames[index]} integration decision`, owner: owners[index % owners.length], state: index % 5 === 0 ? 'Review' : 'Recorded fixture', recordedAt: observedAt }, linked)
    add('evidence', index % 2 ? 'google-drive' : 'github', { accountName: accountNames[index], type: index % 2 ? 'KPI readback fixture' : 'Release evidence fixture', uri: `fixture://evidence/${index + 1}`, observedAt }, linked)
    add('insight', 'notion', { accountName: accountNames[index], summary: 'Current evidence supports a governed next action, not an autonomous provider mutation.', evidenceState: 'synthetic_fixture' }, linked)
    if (index < 15) add('risk', 'hubspot', { accountName: accountNames[index], severity: index % 5 === 0 ? 'High' : 'Medium', owner: owners[index % owners.length], status: 'Open fixture' }, linked)
  }

  for (let index = 0; index < 50; index += 1) {
    const linked = accountId(index % 25)
    const provider = ['posthog', 'neon', 'google-sheets', 'google-analytics', 'search-console'][index % 5]
    add('kpi', provider, { accountName: accountNames[index % 25], name: ['Verified activation', 'Time to first KPI', 'Renewal coverage', 'Integration freshness', 'Readback coverage'][index % 5], formula: 'Validated numerator / eligible denominator', owner: owners[index % owners.length], cadence: 'Weekly', target: index % 5 === 0 ? '≥ 80%' : 'Within approved threshold' }, linked)
    add('metric', provider, { accountName: accountNames[index % 25], kpiId: `can-kpi-${pad(index + 1, 4)}`, period: '2026-W50', value: 60 + index % 39, unit: index % 5 === 1 ? 'days' : '%' }, linked)
  }
  for (let index = 0; index < 30; index += 1) {
    const linked = accountId(index % 25)
    add('signal', ['datadog', 'posthog', 'hubspot'][index % 3], { accountName: accountNames[index % 25], type: ['Connector health', 'Adoption decline', 'Renewal risk', 'Pipeline movement'][index % 4], severity: index % 7 === 0 ? 'High' : 'Medium', observedAt }, linked)
  }

  add('product', 'github', { name: 'Spine Platform', owner: 'Product', status: 'Active fixture' })
  add('product', 'github', { name: 'Spine Workspace', owner: 'Product', status: 'Active fixture' })
  for (let index = 0; index < 12; index += 1) {
    add('feature', 'linear', { productId: index % 2 ? 'can-product-0001' : 'can-product-0002', name: ['Agentic Home', 'Account 360', 'Connector Blueprint', 'Domain Handover'][index % 4], status: index % 4 === 0 ? 'Beta fixture' : 'Active fixture' })
    if (index < 6) add('roadmap', 'linear', { productId: index % 2 ? 'can-product-0001' : 'can-product-0002', horizon: index < 2 ? 'Now' : index < 4 ? 'Next' : 'Later', confidence: `${70 + index * 4}%` })
  }
  for (let index = 0; index < 40; index += 1) {
    const linked = accountId(index % 25)
    add('feedback', 'linear', { accountName: accountNames[index % 25], featureId: `can-feature-${pad(index % 12 + 1, 4)}`, summary: ['Improve KPI mapping clarity', 'Add approval evidence filters', 'Simplify connector onboarding', 'Expand domain handover exports'][index % 4], priority: index % 8 === 0 ? 'High' : 'Normal', status: 'Triaged fixture' }, linked)
  }

  for (let index = 0; index < 5; index += 1) add('repository', 'github', { name: ['spineworkspace-live', 'spine-marketplace', 'spine-docs', 'spine-connectors', 'spine-release-evidence'][index], url: `fixture://github/repository-${index + 1}`, visibility: 'private-fixture', owner: 'Engineering' }, undefined, index === 0 ? 'repo-spineworkspace-live' : undefined)
  for (let index = 0; index < 25; index += 1) {
    const linked = accountId(index % 25)
    add('pull-request', 'github', { repositoryId: 'repo-spineworkspace-live', number: 300 + index, title: `Customer Zero activation change ${index + 1}`, state: index % 4 === 0 ? 'open' : 'merged', reviewState: index % 4 === 0 ? 'review_required' : 'approved_fixture' }, linked)
    if (index < 10) add('incident', 'datadog', { accountName: accountNames[index], service: index % 2 ? 'platform' : 'workbench', severity: index === 0 ? 'critical' : 'medium', state: index % 3 === 0 ? 'active' : 'resolved_fixture', owner: owners[index % owners.length], deploymentId: `can-deployment-${pad(index + 1, 4)}`, ticketId: `ticket-${pad(index + 1, 4)}` }, linked)
  }

  for (let index = 0; index < 12; index += 1) {
    add('campaign', index % 2 ? 'google-ads' : 'mailchimp', { name: ['Customer Zero launch', 'KPI activation series', 'Integration assessment', 'Executive roundtable'][index % 4], status: index % 3 === 0 ? 'Review' : 'Active fixture', owner: owners[index % owners.length], startDate: '2027-01-04', endDate: '2027-03-29' })
    if (index < 8) add('audience', 'mailchimp', { name: ['Integration leaders', 'Revenue operations', 'Customer success', 'Founders'][index % 4], segment: 'Enterprise SaaS', size: 120 + index * 35 })
  }
  for (let index = 0; index < 40; index += 1) add('content', ['mailchimp', 'figma', 'canva'][index % 3], { campaignId: `can-campaign-${pad(index % 12 + 1, 4)}`, title: `${['Integration brief', 'Customer evidence', 'Executive narrative', 'Domain walkthrough'][index % 4]} ${index + 1}`, type: index % 2 ? 'Document' : 'Campaign asset', reviewState: index % 5 === 0 ? 'In review' : 'Approved fixture' })

  add('entitlement', 'spine', { tenantId: customerZeroTenantId, workspaceId: customerZeroWorkspaceId, planKey: 'internal-customer-zero', state: 'active_fixture', reason: 'Customer Zero demonstration entitlement; no checkout or collection occurred' })
  for (let index = 0; index < 10; index += 1) add('quota', 'spine', { planKey: 'internal-customer-zero', metric: ['governed_tool_calls', 'verified_sources', 'active_domains'][index % 3], included: 1000, hardLimit: 1200 })

  return records
}

export const expectedCustomerZeroCounts: Record<string, number> = {
  accounts: 25,
  contacts: 100,
  opportunities: 40,
  projects: 15,
  tasks: 150,
  supportTickets: 50,
  invoices: 30,
  communications: 200,
  documents: 100,
  objectives: 25,
  kpis: 50,
  businessSignals: 30,
}
