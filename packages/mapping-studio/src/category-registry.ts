import type { CategoryContract, ProviderBinding, ResourceTypeDefinition, TraitDefinition } from '../../../contracts/mapping-studio'
import { atlassianProviderBindings } from './atlassian-bindings'

export const mandatoryPolicies = ['tenantScoped', 'workspaceScoped', 'identifiable', 'provenanceTracked', 'auditable', 'versioned', 'approvalRequired', 'idempotent', 'readbackRequired', 'reconcilable']

export const traitLibrary: TraitDefinition[] = [
  ...mandatoryPolicies.map(id => ({ id, family: id === 'identifiable' || id === 'provenanceTracked' ? 'business_context' as const : 'governance' as const, responsibility: 'Mandatory Platform isolation, evidence, and governed execution policy.', mandatory: true })),
  ...['readable', 'listable', 'searchable', 'filterable', 'pageable', 'sortable', 'incrementalSync', 'webhookEnabled', 'bulkReadable'].map(id => ({ id, family: 'data_access' as const, responsibility: 'Authorized provider data access and synchronization capability.' })),
  ...['accountLinked', 'ownerAssigned', 'relationshipAware', 'statusTracked', 'timeBound', 'currencyAware', 'historical'].map(id => ({ id, family: 'business_context' as const, responsibility: 'Reusable business identity, relationship, temporal, and semantic context.' })),
  ...['roleRestricted', 'sensitiveData', 'conflictAware'].map(id => ({ id, family: 'governance' as const, responsibility: 'Additional access, classification, and conflict controls.' })),
  ...['measurable', 'aggregatable', 'goalLinked', 'signalEnabled', 'freshnessTracked', 'cohortAware', 'trendAnalyzable', 'explainable'].map(id => ({ id, family: 'intelligence' as const, responsibility: 'Validated KPI, goal, freshness, cohort, trend, and evidence behavior.' })),
]

const defaultTraits = ['tenantScoped', 'workspaceScoped', 'identifiable', 'provenanceTracked', 'auditable', 'versioned']
const resource = (category: string, name: string, canonicalEntity?: string): ResourceTypeDefinition => ({
  category,
  name,
  version: '1.0.0',
  canonicalEntity: canonicalEntity ?? name.split('_').map(part => part[0].toUpperCase() + part.slice(1)).join(''),
  dataType: `${category}.${name}.v1`,
  traits: defaultTraits,
  operations: [
    { name: 'list', traits: ['listable', 'pageable', 'filterable', 'sortable', 'incrementalSync'] },
    { name: 'read', traits: ['readable'] },
  ],
})
const category = (id: string, label: string, providers: string[], resources: string[]): CategoryContract => ({
  id,
  label,
  providers,
  resourceTypes: resources.map(name => resource(id, name)),
})

const crmAccount = {
  ...resource('crm', 'account', 'Account'),
  traits: [...defaultTraits, 'accountLinked', 'measurable', 'explainable'],
  operations: [
    { name: 'list' as const, traits: ['listable', 'pageable', 'filterable', 'sortable', 'incrementalSync'] },
    { name: 'read' as const, traits: ['readable'] },
    { name: 'create' as const, optional: true, traits: ['approvalRequired', 'idempotent', 'readbackRequired', 'reconcilable'] },
    { name: 'update' as const, optional: true, traits: ['approvalRequired', 'idempotent', 'readbackRequired', 'reconcilable'] },
    { name: 'search' as const, traits: ['searchable', 'filterable'] },
  ],
  relationships: ['contact', 'opportunity', 'subscription'],
  supportedMetrics: ['customer.health_score', 'sales.pipeline_value'],
}
const crmOpportunity = {
  ...resource('crm', 'opportunity', 'Opportunity'),
  traits: [...defaultTraits, 'accountLinked', 'ownerAssigned', 'statusTracked', 'timeBound', 'currencyAware', 'measurable', 'cohortAware', 'explainable'],
  operations: [
    { name: 'list' as const, traits: ['listable', 'pageable', 'filterable', 'sortable', 'incrementalSync'] },
    { name: 'read' as const, traits: ['readable'] },
    { name: 'create' as const, optional: true, traits: ['approvalRequired', 'idempotent', 'readbackRequired', 'reconcilable'] },
    { name: 'update' as const, optional: true, traits: ['approvalRequired', 'idempotent', 'readbackRequired', 'reconcilable'] },
    { name: 'change_stage' as const, optional: true, traits: ['approvalRequired', 'idempotent', 'conflictAware', 'readbackRequired', 'reconcilable'] },
  ],
  relationships: ['account', 'contact', 'owner'],
  supportedMetrics: ['sales.win_rate', 'sales.pipeline_value', 'sales.average_deal_size', 'sales.sales_velocity'],
}

export const categoryContracts: CategoryContract[] = [
  { id: 'crm', label: 'CRM', providers: ['salesforce', 'hubspot', 'zoho', 'dynamics'], resourceTypes: [crmAccount, crmOpportunity, resource('crm', 'contact', 'Contact'), resource('crm', 'lead', 'Lead'), resource('crm', 'activity', 'Activity'), resource('crm', 'product', 'Product'), resource('crm', 'quote', 'Quote'), resource('crm', 'contract', 'Contract'), resource('crm', 'forecast', 'Forecast')] },
  category('billing', 'Billing & Subscription', ['stripe', 'chargebee', 'razorpay'], ['customer', 'subscription', 'invoice', 'payment', 'subscription_history', 'revenue_movement']),
  category('accounting', 'ERP & Accounting', ['sap', 'oracle', 'netsuite', 'tally'], ['ledger', 'transaction', 'order', 'expense', 'cost']),
  category('support', 'Customer Support', ['zendesk', 'freshdesk', 'servicenow'], ['ticket', 'case', 'sla', 'resolution', 'service_calendar']),
  category('customer-success', 'Customer Success', ['gainsight', 'churnzero', 'totango'], ['success_plan', 'health_assessment', 'renewal']),
  category('marketing', 'Marketing', ['hubspot', 'marketo', 'mailchimp'], ['campaign', 'audience', 'engagement', 'lead']),
  category('project-management', 'Project Management', ['jira', 'jira-product-discovery', 'linear', 'asana', 'clickup'], ['project', 'task', 'epic', 'story', 'defect', 'milestone', 'sprint', 'timesheet', 'idea', 'opportunity', 'priority', 'roadmap']),
  category('engineering', 'Engineering', ['github', 'gitlab', 'bitbucket', 'cursor-origin'], ['repository', 'branch', 'commit', 'pull_request', 'release']),
  category('ci-cd', 'CI/CD', ['bitbucket-pipelines', 'circleci', 'jenkins', 'github-actions'], ['pipeline', 'build', 'test', 'deployment', 'execution']),
  category('communication', 'Communication', ['gmail', 'outlook', 'slack', 'teams', 'hubspot'], ['message', 'thread', 'channel', 'conversation', 'email', 'activity']),
  category('calendar', 'Calendar & Meetings', ['google-calendar', 'zoom', 'teams'], ['event', 'meeting', 'participant', 'transcript']),
  category('knowledge', 'Knowledge Management', ['notion', 'confluence', 'coda'], ['page', 'document', 'decision', 'specification', 'database', 'article']),
  category('storage', 'Storage', ['google-drive', 'dropbox', 'onedrive', 's3'], ['file', 'folder', 'artifact', 'revision']),
  category('hrms', 'HRMS', ['workday', 'bamboohr', 'zoho-people'], ['employee', 'department', 'leave', 'position']),
  category('product-analytics', 'Product Analytics', ['mixpanel', 'amplitude', 'posthog'], ['event', 'session', 'feature', 'cohort', 'usage']),
  category('identity', 'Identity & Access', ['clerk', 'okta', 'entra-id'], ['principal', 'group', 'membership', 'role']),
  category('observability', 'Observability', ['datadog', 'sentry', 'grafana'], ['alert', 'incident', 'trace', 'metric']),
  category('ai-hosts', 'AI Hosts', ['chatgpt', 'claude', 'gemini', 'cursor', 'cursor-origin', 'cursor-cloud-agents', 'rovo'], ['host_binding', 'context_request', 'tool_invocation', 'agent_session', 'proposal', 'outcome']),
]

const accountBindings: Record<string, { id: string; name: string; industry: string; revenue: string; rating: string; modified: string }> = {
  salesforce: { id: 'Id', name: 'Name', industry: 'Industry', revenue: 'AnnualRevenue', rating: 'Rating', modified: 'LastModifiedDate' },
  hubspot: { id: 'hs_object_id', name: 'name', industry: 'industry', revenue: 'annualrevenue', rating: 'hs_rating', modified: 'hs_lastmodifieddate' },
  zoho: { id: 'id', name: 'Account_Name', industry: 'Industry', revenue: 'Annual_Revenue', rating: 'Rating', modified: 'Modified_Time' },
}
const providerSamples: Record<string, { id: string; name: string; industry: string; revenue: string; rating: string; modified: string }> = {
  salesforce: { id: '0016g00000AB123', name: ' Acme Systems ', industry: 'technology', revenue: '1250000.50', rating: 'Hot', modified: '2026-12-11T09:30:00.000Z' },
  hubspot: { id: '48291047502', name: ' Acme Systems ', industry: 'technology', revenue: '1250000.50', rating: 'Hot', modified: '2026-12-11T09:30:00.000Z' },
  zoho: { id: 'ZCRM-ACC-1042', name: ' Acme Systems ', industry: 'technology', revenue: '1250000.50', rating: 'Hot', modified: '2026-12-11T09:30:00.000Z' },
}

const binding = (providerId: string, resourceType: string, fields: ProviderBinding['fields']): ProviderBinding => ({ providerId, category: 'crm', resourceType, version: 'provider-binding.v1', fields })

const baseProviderBindings: ProviderBinding[] = [
  ...Object.entries(accountBindings).map(([providerId, names]) => binding(providerId, 'account', [
    { canonicalProperty: 'account_id', sourceField: names.id, type: 'Provider ID', sample: providerSamples[providerId].id, description: 'Provider record identity' },
    { canonicalProperty: 'name', sourceField: names.name, type: 'Text', sample: providerSamples[providerId].name, description: 'Account display name' },
    { canonicalProperty: 'industry', sourceField: names.industry, type: 'Picklist', sample: providerSamples[providerId].industry, description: 'Provider industry label' },
    { canonicalProperty: 'annual_revenue', sourceField: names.revenue, type: 'Currency', sample: providerSamples[providerId].revenue, description: 'Annual revenue in provider currency' },
    { canonicalProperty: 'health_score', sourceField: names.rating, type: 'Picklist', sample: providerSamples[providerId].rating, description: 'Provider-specific rating; insufficient for health scoring' },
    { canonicalProperty: 'updated_at', sourceField: names.modified, type: 'Datetime', sample: providerSamples[providerId].modified, description: 'Provider modification timestamp' },
  ])),
  ...['salesforce', 'hubspot', 'zoho'].map(providerId => {
    const names = providerId === 'salesforce'
      ? { id: 'Id', name: 'Name', amount: 'Amount', stage: 'StageName', close: 'CloseDate', account: 'AccountId', owner: 'OwnerId' }
      : providerId === 'hubspot'
        ? { id: 'hs_object_id', name: 'dealname', amount: 'amount', stage: 'dealstage', close: 'closedate', account: 'company_id', owner: 'hubspot_owner_id' }
        : { id: 'id', name: 'Deal_Name', amount: 'Amount', stage: 'Stage', close: 'Closing_Date', account: 'Account_Name', owner: 'Owner' }
    return binding(providerId, 'opportunity', [
      { canonicalProperty: 'canonical_id', sourceField: names.id, type: 'Provider ID', sample: `OPP-${providerId.toUpperCase()}-1024` },
      { canonicalProperty: 'name', sourceField: names.name, type: 'Text', sample: 'Acme expansion' },
      { canonicalProperty: 'monetary_value', sourceField: names.amount, type: 'Currency', sample: '250000' },
      { canonicalProperty: 'lifecycle_stage', sourceField: names.stage, type: 'Picklist', sample: 'won' },
      { canonicalProperty: 'expected_close_date', sourceField: names.close, type: 'Date', sample: '2027-01-20' },
      { canonicalProperty: 'account_id', sourceField: names.account, type: 'Association', sample: '0016g00000AB123' },
      { canonicalProperty: 'owner_id', sourceField: names.owner, type: 'Principal', sample: 'owner-42' },
    ])
  }),
]

export const mappingLayers = [
  { level: 'L0' as const, owner: 'Spine Platform', contract: 'Global traits, mandatory policies, and foundational data types' },
  { level: 'L1' as const, owner: 'Spine Platform', contract: 'Category contracts and versioned resource types' },
  { level: 'L2' as const, owner: 'Spine Marketplace', contract: 'Provider adapters and capability bindings' },
  { level: 'L3' as const, owner: 'Customer organization', contract: 'Tenant schemas, custom fields, identity and mapping overrides' },
  { level: 'L4' as const, owner: 'Shared templates and customer configuration', contract: 'Domain KPI definitions, goals, signals, and workflows' },
]


export const providerBindings: ProviderBinding[] = [...baseProviderBindings, ...atlassianProviderBindings]
