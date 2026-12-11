import type { OrganizationMemoryEvent, OrganizationProfile } from './organization-memory'
import { customerZeroProfile } from './customer-zero-blueprint'

export const developmentOrganizationProfile: OrganizationProfile = {
  tenantId: 'tenant-development',
  workspaceId: 'workspace-development',
  organization: 'Example Technologies',
  businessModel: 'hybrid',
  industry: 'Technology & Software',
  role: 'CTO / Integration Architect',
  objectives: [
    { id: 'grr', label: 'Gross revenue retention', target: '95%' },
    { id: 'utilization', label: 'Team utilization', target: '75%' },
    { id: 'milestones', label: 'Delivery milestones', target: '95% on time' },
  ],
  applications: ['Salesforce', 'Notion'],
}

export const developmentOrganizationEvents: OrganizationMemoryEvent[] = [
  {
    id: 'evt-seed-organization',
    revision: 1,
    eventType: 'organization.seeded',
    providerId: 'spine',
    connectionId: 'organization-profile',
    evidence: 'development_sample',
    correlationId: 'corr_seed_organization',
    planHash: 'sha256:development-organization-v1',
    occurredAt: '2026-12-10T12:00:00.000Z',
    payload: { name: 'Example Technologies', scope: 'Organization', state: 'seeded', readback: 'not_observed', dispatched: false },
  },
  {
    id: 'evt-seed-salesforce',
    revision: 2,
    eventType: 'connector.authorized',
    providerId: 'salesforce',
    connectionId: 'conn_salesforce_revenue',
    evidence: 'development_sample',
    correlationId: 'corr_seed_salesforce',
    planHash: 'sha256:development-salesforce-v1',
    occurredAt: '2026-12-10T12:05:00.000Z',
    payload: { name: 'Salesforce · Revenue', scope: 'Organization', state: 'authorized_sample', readback: 'matched_sample', dispatched: false },
  },
  {
    id: 'evt-seed-notion',
    revision: 3,
    eventType: 'connector.readback',
    providerId: 'notion',
    connectionId: 'conn_notion_company_kb',
    evidence: 'development_sample',
    correlationId: 'corr_seed_notion',
    planHash: 'sha256:development-notion-v1',
    occurredAt: '2026-12-10T12:10:00.000Z',
    payload: { name: 'Notion · Company KB', scope: 'Organization', state: 'readback_sample', readback: 'matched_sample', dispatched: false },
  },
  {
    id: 'evt-seed-hubspot',
    revision: 4,
    eventType: 'connector.proposed',
    providerId: 'hubspot',
    connectionId: 'conn_hubspot_gtm',
    evidence: 'development_sample',
    correlationId: 'corr_seed_hubspot',
    planHash: 'sha256:development-hubspot-v1',
    occurredAt: '2026-12-10T12:15:00.000Z',
    payload: { name: 'HubSpot · GTM', scope: 'Workspace', state: 'proposed', readback: 'not_observed', dispatched: false },
  },
]


export const customerZeroOrganizationProfile: OrganizationProfile = customerZeroProfile

export const customerZeroOrganizationEvents: OrganizationMemoryEvent[] = [
  {
    id: 'evt-cz-organization', revision: 1, eventType: 'organization.seeded', providerId: 'spine', connectionId: 'organization-profile-customer-zero', evidence: 'development_sample', correlationId: 'corr_cz_organization', planHash: 'sha256:customer-zero-organization-v1', occurredAt: '2026-12-11T09:00:00.000Z',
    payload: { name: 'Spine InnovTech Private Limited', scope: 'Organization', state: 'fixture_seeded', readback: 'not_observed', dispatched: false },
  },
  {
    id: 'evt-cz-hubspot', revision: 2, eventType: 'connector.proposed', providerId: 'hubspot', connectionId: 'conn_hubspot_cz_gtm', evidence: 'development_sample', correlationId: 'corr_cz_hubspot', planHash: 'sha256:customer-zero-hubspot-v1', occurredAt: '2026-12-11T09:05:00.000Z',
    payload: { name: 'HubSpot · Customer Zero GTM', scope: 'Organization', state: 'proposed', readback: 'not_observed', dispatched: false },
  },
  {
    id: 'evt-cz-linear', revision: 3, eventType: 'connector.proposed', providerId: 'linear', connectionId: 'conn_linear_cz_delivery', evidence: 'development_sample', correlationId: 'corr_cz_linear', planHash: 'sha256:customer-zero-linear-v1', occurredAt: '2026-12-11T09:10:00.000Z',
    payload: { name: 'Linear · Customer Zero Delivery', scope: 'Organization', state: 'proposed', readback: 'not_observed', dispatched: false },
  },
  {
    id: 'evt-cz-zendesk', revision: 4, eventType: 'connector.proposed', providerId: 'zendesk', connectionId: 'conn_zendesk_cz_support', evidence: 'development_sample', correlationId: 'corr_cz_zendesk', planHash: 'sha256:customer-zero-zendesk-v1', occurredAt: '2026-12-11T09:15:00.000Z',
    payload: { name: 'Zendesk · Customer Zero Support', scope: 'Organization', state: 'proposed', readback: 'not_observed', dispatched: false },
  },
  {
    id: 'evt-cz-github', revision: 5, eventType: 'connector.proposed', providerId: 'github', connectionId: 'conn_github_cz_engineering', evidence: 'development_sample', correlationId: 'corr_cz_github', planHash: 'sha256:customer-zero-github-v1', occurredAt: '2026-12-11T09:20:00.000Z',
    payload: { name: 'GitHub · Customer Zero Engineering', scope: 'Organization', state: 'proposed', readback: 'not_observed', dispatched: false },
  },
]
