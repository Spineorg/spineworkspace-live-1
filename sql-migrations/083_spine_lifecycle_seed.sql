-- =============================================================================
-- 083_spine_lifecycle_seed.sql
--
-- Seed data for the tenant-user organizational lifecycle schema (082).
-- Populates the reference tables that drive classification, RBAC, and
-- frontend projection routing.
--
-- Source: App-Category Entity Domain Model (3-layer classification)
-- =============================================================================

-- ─── Business Domains (9 domains, Layer 2) ─────────────────────────────────

INSERT INTO platform.business_domains (id, name, sensitivity, description, sort_order) VALUES
  ('domain-revenue',        'Revenue',        'restricted',   'Sales pipeline, deals, forecasting, quota',                    1),
  ('domain-people',         'People',         'confidential', 'HR, recruiting, compensation, org structure',                  2),
  ('domain-product',        'Product',        'internal',     'Product analytics, roadmap, feature usage',                    3),
  ('domain-operations',     'Operations',     'internal',     'Process management, compliance, vendor ops',                   4),
  ('domain-finance',        'Finance',        'confidential', 'Billing, invoicing, ARR, collections',                        5),
  ('domain-legal',          'Legal',          'confidential', 'Contracts, compliance, regulatory, IP',                        6),
  ('domain-communications', 'Communications', 'restricted',   'Email, chat, video, meeting transcripts',                     7),
  ('domain-knowledge',      'Knowledge',      'internal',     'Documentation, wiki, institutional memory',                   8),
  ('domain-platform',       'Platform',       'restricted',   'Identity, infrastructure, CI/CD, observability',              9)
ON CONFLICT (id) DO NOTHING;

-- ─── App Categories (19 categories, Layer 1) ───────────────────────────────

INSERT INTO platform.app_categories (id, name, business_domain_id, description, primary_app_examples, sort_order) VALUES
  ('cat-crm',                  'CRM',                     'domain-revenue',        'Customer relationship management',           ARRAY['Salesforce','HubSpot','Pipedrive','Close'],                 1),
  ('cat-marketing-automation', 'Marketing Automation',    'domain-revenue',        'Campaign, lead gen, nurture',                ARRAY['HubSpot Marketing','Marketo','Mailchimp','ActiveCampaign'], 2),
  ('cat-revops',               'Revenue Operations',      'domain-revenue',        'Revenue intelligence, forecasting, quota',   ARRAY['Clari','Gong','Chorus','People.ai'],                       3),
  ('cat-support',              'Support & Helpdesk',      'domain-operations',     'Ticket management, customer support',        ARRAY['Zendesk','Intercom','Freshdesk','Help Scout'],              4),
  ('cat-finance-billing',      'Finance & Billing',       'domain-finance',        'Invoicing, payments, accounting',            ARRAY['Stripe','QuickBooks','Xero','Chargebee'],                  5),
  ('cat-hris',                 'HRIS & People',           'domain-people',         'HR information systems, people ops',         ARRAY['BambooHR','Workday','Gusto','Rippling'],                   6),
  ('cat-recruiting',           'Recruiting & ATS',        'domain-people',         'Applicant tracking, hiring pipeline',        ARRAY['Greenhouse','Lever','Ashby','Workable'],                   7),
  ('cat-product-analytics',    'Product Analytics',       'domain-product',        'Usage, funnel, feature analytics',           ARRAY['Amplitude','Mixpanel','PostHog','Pendo'],                  8),
  ('cat-project-tracking',     'Project & Issue Tracking','domain-operations',     'Task, sprint, issue management',             ARRAY['Linear','Jira','Asana','Shortcut'],                        9),
  ('cat-devops',               'DevOps & CI/CD',          'domain-platform',       'Build, deploy, infrastructure',              ARRAY['GitHub','GitLab','CircleCI','Vercel'],                     10),
  ('cat-observability',        'Observability & Monitoring','domain-platform',     'APM, logging, alerting',                     ARRAY['Datadog','Sentry','PagerDuty','Grafana'],                  11),
  ('cat-legal-contract',       'Legal & Contract',        'domain-legal',          'Contract lifecycle, e-signature, compliance', ARRAY['Ironclad','DocuSign','PandaDoc','Notion CLM'],             12),
  ('cat-it-identity',          'IT & Identity',           'domain-platform',       'SSO, directory, device management',          ARRAY['Okta','Azure AD','JumpCloud','1Password'],                 13),
  ('cat-comms-email',          'Communications — Email',  'domain-communications', 'Email, calendar, scheduling',                ARRAY['Gmail','Outlook','Superhuman','Front'],                   14),
  ('cat-comms-chat',           'Communications — Chat',   'domain-communications', 'Team messaging, channels',                   ARRAY['Slack','Teams','Discord'],                                15),
  ('cat-comms-video',          'Communications — Video',  'domain-communications', 'Video conferencing, meeting records',         ARRAY['Zoom','Google Meet','Loom','Around'],                      16),
  ('cat-knowledge-docs',       'Knowledge & Docs',        'domain-knowledge',      'Documentation, wiki, knowledge base',         ARRAY['Notion','Confluence','Coda','Google Docs'],               17),
  ('cat-executive',            'Executive & Board',       'domain-revenue',        'Board reporting, exec dashboards',             ARRAY['Carta','Visible','Causal'],                               18),
  ('cat-marketplace',          'Marketplace & Platform',  'domain-platform',       'App store, integrations, ecosystem',           ARRAY['Zapier','Make','Workato','Tray.io'],                      19)
ON CONFLICT (id) DO NOTHING;

-- ─── Domain Entity Types ───────────────────────────────────────────────────
-- Maps each app category to the entity types it produces and their canonical tables.

INSERT INTO platform.domain_entity_types (app_category_id, business_domain_id, entity_type, canonical_table, description) VALUES
  -- CRM
  ('cat-crm', 'domain-revenue', 'Account',     'spine.entities', 'Company / org account'),
  ('cat-crm', 'domain-revenue', 'Contact',     'spine.entities', 'Person at an account'),
  ('cat-crm', 'domain-revenue', 'Deal',        'spine.entities', 'Sales opportunity'),
  ('cat-crm', 'domain-revenue', 'Pipeline',    'spine.entities', 'Deal stage container'),
  -- Marketing Automation
  ('cat-marketing-automation', 'domain-revenue', 'Campaign',    'spine.entities', 'Marketing campaign'),
  ('cat-marketing-automation', 'domain-revenue', 'Lead',        'spine.entities', 'Marketing qualified lead'),
  ('cat-marketing-automation', 'domain-revenue', 'Form',        'spine.entities', 'Lead capture form'),
  -- Revenue Operations
  ('cat-revops', 'domain-revenue', 'Forecast',    'spine.entities', 'Revenue forecast'),
  ('cat-revops', 'domain-revenue', 'Quota',       'spine.entities', 'Sales quota assignment'),
  ('cat-revops', 'domain-revenue', 'CallRecording','spine.entities', 'Conversation intelligence recording'),
  -- Support & Helpdesk
  ('cat-support', 'domain-operations', 'Ticket',      'spine.entities', 'Support ticket'),
  ('cat-support', 'domain-operations', 'Conversation','spine.entities', 'Support conversation thread'),
  ('cat-support', 'domain-operations', 'KBArticle',   'knowledge.documents', 'Help center article'),
  -- Finance & Billing
  ('cat-finance-billing', 'domain-finance', 'Invoice',      'spine.entities', 'Billing invoice'),
  ('cat-finance-billing', 'domain-finance', 'Subscription', 'spine.entities', 'Recurring subscription'),
  ('cat-finance-billing', 'domain-finance', 'Payment',      'spine.entities', 'Payment transaction'),
  -- HRIS & People
  ('cat-hris', 'domain-people', 'Employee',     'spine.entities', 'Employee record'),
  ('cat-hris', 'domain-people', 'Department',   'spine.entities', 'Org department'),
  ('cat-hris', 'domain-people', 'TimeOff',      'spine.entities', 'Leave / PTO request'),
  -- Recruiting & ATS
  ('cat-recruiting', 'domain-people', 'Candidate',    'spine.entities', 'Job candidate'),
  ('cat-recruiting', 'domain-people', 'JobOpening',   'spine.entities', 'Open position'),
  ('cat-recruiting', 'domain-people', 'Interview',    'spine.entities', 'Interview event'),
  -- Product Analytics
  ('cat-product-analytics', 'domain-product', 'FeatureUsage', 'spine.entities', 'Feature adoption metric'),
  ('cat-product-analytics', 'domain-product', 'Funnel',       'spine.entities', 'Conversion funnel'),
  ('cat-product-analytics', 'domain-product', 'Cohort',       'spine.entities', 'User cohort'),
  -- Project & Issue Tracking
  ('cat-project-tracking', 'domain-operations', 'Issue',    'spine.entities', 'Work item / issue'),
  ('cat-project-tracking', 'domain-operations', 'Sprint',   'spine.entities', 'Sprint / iteration'),
  ('cat-project-tracking', 'domain-operations', 'Project',  'spine.entities', 'Project container'),
  -- DevOps & CI/CD
  ('cat-devops', 'domain-platform', 'Repository',   'spine.entities', 'Code repository'),
  ('cat-devops', 'domain-platform', 'Deployment',   'spine.entities', 'Deploy event'),
  ('cat-devops', 'domain-platform', 'BuildRun',     'spine.entities', 'CI build run'),
  -- Observability & Monitoring
  ('cat-observability', 'domain-platform', 'Incident',  'spine.entities', 'Production incident'),
  ('cat-observability', 'domain-platform', 'Alert',     'spine.entities', 'Monitoring alert'),
  ('cat-observability', 'domain-platform', 'Metric',    'spine.entities', 'Operational metric'),
  -- Legal & Contract
  ('cat-legal-contract', 'domain-legal', 'Contract',   'spine.entities', 'Legal contract'),
  ('cat-legal-contract', 'domain-legal', 'Signature',  'spine.entities', 'E-signature envelope'),
  ('cat-legal-contract', 'domain-legal', 'Amendment',  'spine.entities', 'Contract amendment'),
  -- IT & Identity
  ('cat-it-identity', 'domain-platform', 'IdentityUser', 'spine.entities', 'SSO / directory user'),
  ('cat-it-identity', 'domain-platform', 'AccessGroup',  'spine.entities', 'Permission group'),
  ('cat-it-identity', 'domain-platform', 'Device',       'spine.entities', 'Managed device'),
  -- Communications — Email
  ('cat-comms-email', 'domain-communications', 'EmailThread', 'spine.entities', 'Email conversation'),
  ('cat-comms-email', 'domain-communications', 'CalendarEvent','spine.entities', 'Calendar event'),
  -- Communications — Chat
  ('cat-comms-chat', 'domain-communications', 'ChatMessage', 'spine.entities', 'Chat message / thread'),
  ('cat-comms-chat', 'domain-communications', 'Channel',     'spine.entities', 'Chat channel'),
  -- Communications — Video
  ('cat-comms-video', 'domain-communications', 'MeetingRecording', 'spine.entities', 'Meeting recording + transcript'),
  -- Knowledge & Docs
  ('cat-knowledge-docs', 'domain-knowledge', 'Document',   'knowledge.documents', 'Wiki / doc page'),
  ('cat-knowledge-docs', 'domain-knowledge', 'Snippet',    'knowledge.chunks',    'Reusable content snippet'),
  -- Executive & Board
  ('cat-executive', 'domain-revenue', 'BoardReport',  'spine.entities', 'Board deck / report'),
  ('cat-executive', 'domain-revenue', 'KPI',          'spine.entities', 'Executive KPI metric'),
  -- Marketplace & Platform
  ('cat-marketplace', 'domain-platform', 'Integration', 'spine.entities', 'Connected integration'),
  ('cat-marketplace', 'domain-platform', 'Webhook',     'spine.entities', 'Webhook endpoint')
ON CONFLICT (app_category_id, entity_type) DO NOTHING;

-- ─── Domain Event Types ────────────────────────────────────────────────────

INSERT INTO platform.domain_event_types (app_category_id, business_domain_id, event_type, entity_type, description) VALUES
  -- Revenue events
  ('cat-crm', 'domain-revenue', 'deal.created',       'Deal',    'New deal opened'),
  ('cat-crm', 'domain-revenue', 'deal.stage_changed',  'Deal',    'Deal moved to new stage'),
  ('cat-crm', 'domain-revenue', 'deal.won',            'Deal',    'Deal closed-won'),
  ('cat-crm', 'domain-revenue', 'deal.lost',           'Deal',    'Deal closed-lost'),
  ('cat-crm', 'domain-revenue', 'contact.created',     'Contact', 'New contact added'),
  ('cat-crm', 'domain-revenue', 'account.created',     'Account', 'New account created'),
  ('cat-marketing-automation', 'domain-revenue', 'lead.captured',   'Lead',     'New lead captured'),
  ('cat-marketing-automation', 'domain-revenue', 'campaign.sent',   'Campaign', 'Campaign deployed'),
  ('cat-revops', 'domain-revenue', 'forecast.updated',   'Forecast', 'Forecast revised'),
  -- People events
  ('cat-hris', 'domain-people', 'employee.onboarded',  'Employee',  'Employee started'),
  ('cat-hris', 'domain-people', 'employee.offboarded', 'Employee',  'Employee departed'),
  ('cat-hris', 'domain-people', 'department.changed',  'Department','Dept restructured'),
  ('cat-recruiting', 'domain-people', 'candidate.applied',   'Candidate', 'Application received'),
  ('cat-recruiting', 'domain-people', 'candidate.hired',     'Candidate', 'Offer accepted'),
  -- Operations events
  ('cat-support', 'domain-operations', 'ticket.created',   'Ticket', 'New support ticket'),
  ('cat-support', 'domain-operations', 'ticket.resolved',  'Ticket', 'Ticket resolved'),
  ('cat-project-tracking', 'domain-operations', 'issue.created',   'Issue',  'New issue filed'),
  ('cat-project-tracking', 'domain-operations', 'issue.completed', 'Issue',  'Issue completed'),
  ('cat-project-tracking', 'domain-operations', 'sprint.started',  'Sprint', 'Sprint kicked off'),
  -- Finance events
  ('cat-finance-billing', 'domain-finance', 'invoice.created',  'Invoice',      'Invoice generated'),
  ('cat-finance-billing', 'domain-finance', 'invoice.paid',     'Invoice',      'Payment received'),
  ('cat-finance-billing', 'domain-finance', 'subscription.renewed',  'Subscription', 'Subscription renewed'),
  ('cat-finance-billing', 'domain-finance', 'subscription.churned',  'Subscription', 'Subscription cancelled'),
  -- Platform events
  ('cat-devops', 'domain-platform', 'deployment.succeeded', 'Deployment', 'Deploy completed'),
  ('cat-devops', 'domain-platform', 'deployment.failed',    'Deployment', 'Deploy failed'),
  ('cat-observability', 'domain-platform', 'incident.triggered', 'Incident', 'Incident opened'),
  ('cat-observability', 'domain-platform', 'incident.resolved',  'Incident', 'Incident resolved'),
  -- Legal events
  ('cat-legal-contract', 'domain-legal', 'contract.executed', 'Contract',  'Contract signed'),
  ('cat-legal-contract', 'domain-legal', 'contract.expired',  'Contract',  'Contract expired'),
  -- Communications events
  ('cat-comms-email', 'domain-communications', 'email.received',    'EmailThread',      'Inbound email'),
  ('cat-comms-chat', 'domain-communications',  'message.posted',    'ChatMessage',      'New chat message'),
  ('cat-comms-video', 'domain-communications', 'meeting.completed', 'MeetingRecording', 'Meeting ended')
ON CONFLICT (app_category_id, event_type) DO NOTHING;

-- ─── Lifecycle Stages per Business Domain (Layer 3) ────────────────────────

INSERT INTO platform.lifecycle_stages (id, business_domain_id, name, sort_order, terminal, description) VALUES
  -- Revenue
  ('stage-rev-prospect',    'domain-revenue', 'Prospect',     1, false, 'Identified but not engaged'),
  ('stage-rev-qualified',   'domain-revenue', 'Qualified',    2, false, 'Meets ICP criteria'),
  ('stage-rev-negotiating', 'domain-revenue', 'Negotiating',  3, false, 'Active deal in progress'),
  ('stage-rev-closed-won',  'domain-revenue', 'Closed Won',   4, true,  'Deal completed successfully'),
  ('stage-rev-closed-lost', 'domain-revenue', 'Closed Lost',  5, true,  'Deal lost'),
  ('stage-rev-churned',     'domain-revenue', 'Churned',      6, true,  'Customer churned post-close'),
  -- People
  ('stage-ppl-candidate',   'domain-people', 'Candidate',    1, false, 'Applicant in pipeline'),
  ('stage-ppl-hired',       'domain-people', 'Hired',        2, false, 'Offer accepted'),
  ('stage-ppl-onboarding',  'domain-people', 'Onboarding',   3, false, 'In onboarding program'),
  ('stage-ppl-active',      'domain-people', 'Active',       4, false, 'Fully onboarded employee'),
  ('stage-ppl-offboarded',  'domain-people', 'Offboarded',   5, true,  'Departed the organization'),
  -- Product
  ('stage-prod-discovery',  'domain-product', 'Discovery',   1, false, 'Feature in research'),
  ('stage-prod-building',   'domain-product', 'Building',    2, false, 'In development'),
  ('stage-prod-launched',   'domain-product', 'Launched',    3, false, 'Live in production'),
  ('stage-prod-mature',     'domain-product', 'Mature',      4, false, 'Stable and adopted'),
  ('stage-prod-sunset',     'domain-product', 'Sunset',      5, true,  'Deprecated / removed'),
  -- Operations
  ('stage-ops-open',        'domain-operations', 'Open',       1, false, 'Work item created'),
  ('stage-ops-in-progress', 'domain-operations', 'In Progress',2, false, 'Actively being worked'),
  ('stage-ops-review',      'domain-operations', 'Review',     3, false, 'Pending review / approval'),
  ('stage-ops-done',        'domain-operations', 'Done',       4, true,  'Completed'),
  -- Finance
  ('stage-fin-draft',       'domain-finance', 'Draft',      1, false, 'Invoice / record drafted'),
  ('stage-fin-sent',        'domain-finance', 'Sent',       2, false, 'Sent to recipient'),
  ('stage-fin-paid',        'domain-finance', 'Paid',       3, true,  'Payment received'),
  ('stage-fin-overdue',     'domain-finance', 'Overdue',    4, false, 'Past due date'),
  ('stage-fin-written-off', 'domain-finance', 'Written Off',5, true,  'Uncollectible'),
  -- Legal
  ('stage-leg-drafting',    'domain-legal', 'Drafting',    1, false, 'Contract being drafted'),
  ('stage-leg-review',      'domain-legal', 'In Review',   2, false, 'Under legal review'),
  ('stage-leg-executed',    'domain-legal', 'Executed',    3, false, 'Signed and active'),
  ('stage-leg-expired',     'domain-legal', 'Expired',     4, true,  'Contract term ended'),
  -- Communications
  ('stage-com-active',      'domain-communications', 'Active',    1, false, 'Ongoing thread'),
  ('stage-com-archived',    'domain-communications', 'Archived',  2, true,  'No longer active'),
  -- Knowledge
  ('stage-knw-draft',       'domain-knowledge', 'Draft',      1, false, 'Document in draft'),
  ('stage-knw-published',   'domain-knowledge', 'Published',  2, false, 'Live and accessible'),
  ('stage-knw-archived',    'domain-knowledge', 'Archived',   3, true,  'Superseded or retired'),
  -- Platform
  ('stage-plt-provisioning','domain-platform', 'Provisioning',1, false, 'Being set up'),
  ('stage-plt-active',      'domain-platform', 'Active',      2, false, 'Running in production'),
  ('stage-plt-degraded',    'domain-platform', 'Degraded',    3, false, 'Partial outage'),
  ('stage-plt-decommissioned','domain-platform','Decommissioned',4,true,'Removed from service')
ON CONFLICT (id) DO NOTHING;

-- ─── Organizational Roles ──────────────────────────────────────────────────

INSERT INTO platform.org_roles (id, name, category, description, is_system_role) VALUES
  -- Executive
  ('role-ceo',         'CEO',                 'executive',   'Chief Executive Officer',                true),
  ('role-cro',         'CRO',                 'executive',   'Chief Revenue Officer',                  true),
  ('role-cfo',         'CFO',                 'executive',   'Chief Financial Officer',                true),
  ('role-cpo',         'CPO',                 'executive',   'Chief Product Officer',                  true),
  ('role-cto',         'CTO',                 'executive',   'Chief Technology Officer',               true),
  ('role-coo',         'COO',                 'executive',   'Chief Operating Officer',                true),
  ('role-founder',     'Founder',             'executive',   'Company founder / co-founder',           true),
  -- Management
  ('role-sales-mgr',   'Sales Manager',       'management',  'Manages sales team and pipeline',        true),
  ('role-cs-mgr',      'CS Manager',          'management',  'Manages customer success team',          true),
  ('role-hr-mgr',      'HR Manager',          'management',  'Manages people operations',              true),
  ('role-hr-director', 'HR Director',         'management',  'Directs people strategy',                true),
  ('role-eng-mgr',     'Engineering Manager', 'management',  'Manages engineering team',               true),
  ('role-product-mgr', 'Product Manager',     'management',  'Manages product roadmap',                true),
  ('role-marketing-mgr','Marketing Manager',  'management',  'Manages marketing programs',             true),
  ('role-finance-mgr', 'Finance Manager',     'management',  'Manages financial operations',           true),
  -- Operational
  ('role-sales-rep',   'Sales Rep',           'operational', 'Individual contributor — sales',          true),
  ('role-cs-rep',      'CS Rep',              'operational', 'Individual contributor — customer success',true),
  ('role-revops',      'RevOps Analyst',      'operational', 'Revenue operations analyst',              true),
  ('role-engineer',    'Engineer',            'operational', 'Individual contributor — engineering',     true),
  ('role-designer',    'Designer',            'operational', 'Individual contributor — design',          true),
  ('role-recruiter',   'Recruiter',           'operational', 'Talent acquisition',                      true),
  ('role-legal-ops',   'Legal Ops',           'operational', 'Legal operations / paralegal',            true),
  ('role-it-admin',    'IT Admin',            'operational', 'IT administration',                       true),
  -- Platform
  ('role-platform-admin','Platform Admin',    'platform',    'SpineWorkspace platform administrator',    true),
  ('role-viewer',        'Viewer',            'platform',    'Read-only platform access',               true)
ON CONFLICT (id) DO NOTHING;

-- ─── Domain Role Access Matrix (RBAC) ──────────────────────────────────────
-- Defines what access each role has to each business domain.

INSERT INTO platform.domain_role_access (business_domain_id, org_role_id, access_level, conditions) VALUES
  -- CEO / Founder: full read on everything, write on revenue + operations
  ('domain-revenue',        'role-ceo',     'write',        NULL),
  ('domain-people',         'role-ceo',     'full_read',    NULL),
  ('domain-product',        'role-ceo',     'full_read',    NULL),
  ('domain-operations',     'role-ceo',     'full_read',    NULL),
  ('domain-finance',        'role-ceo',     'full_read',    NULL),
  ('domain-legal',          'role-ceo',     'full_read',    NULL),
  ('domain-communications', 'role-ceo',     'full_read',    NULL),
  ('domain-knowledge',      'role-ceo',     'full_read',    NULL),
  ('domain-platform',       'role-ceo',     'full_read',    NULL),
  -- Founder: same as CEO
  ('domain-revenue',        'role-founder', 'write',        NULL),
  ('domain-people',         'role-founder', 'full_read',    NULL),
  ('domain-product',        'role-founder', 'full_read',    NULL),
  ('domain-operations',     'role-founder', 'full_read',    NULL),
  ('domain-finance',        'role-founder', 'full_read',    NULL),
  ('domain-legal',          'role-founder', 'full_read',    NULL),
  ('domain-communications', 'role-founder', 'full_read',    NULL),
  ('domain-knowledge',      'role-founder', 'full_read',    NULL),
  ('domain-platform',       'role-founder', 'write',        NULL),
  -- CRO: write revenue, partial read people/product
  ('domain-revenue',        'role-cro',     'write',        NULL),
  ('domain-people',         'role-cro',     'partial_read', 'headcount and org chart only'),
  ('domain-product',        'role-cro',     'partial_read', 'usage metrics only'),
  ('domain-operations',     'role-cro',     'partial_read', NULL),
  ('domain-finance',        'role-cro',     'full_read',    NULL),
  ('domain-communications', 'role-cro',     'full_read',    NULL),
  -- CFO: write finance, full read revenue
  ('domain-revenue',        'role-cfo',     'full_read',    NULL),
  ('domain-people',         'role-cfo',     'partial_read', 'compensation and headcount only'),
  ('domain-finance',        'role-cfo',     'write',        NULL),
  ('domain-legal',          'role-cfo',     'full_read',    NULL),
  ('domain-operations',     'role-cfo',     'partial_read', NULL),
  -- CPO: write product, partial read revenue
  ('domain-revenue',        'role-cpo',     'partial_read', 'pipeline for roadmap prioritization'),
  ('domain-product',        'role-cpo',     'write',        NULL),
  ('domain-operations',     'role-cpo',     'full_read',    NULL),
  ('domain-knowledge',      'role-cpo',     'full_read',    NULL),
  -- CTO: write platform + product, full read operations
  ('domain-product',        'role-cto',     'write',        NULL),
  ('domain-operations',     'role-cto',     'full_read',    NULL),
  ('domain-platform',       'role-cto',     'write',        NULL),
  ('domain-knowledge',      'role-cto',     'full_read',    NULL),
  -- COO: write operations, full read across
  ('domain-revenue',        'role-coo',     'full_read',    NULL),
  ('domain-people',         'role-coo',     'full_read',    NULL),
  ('domain-operations',     'role-coo',     'write',        NULL),
  ('domain-finance',        'role-coo',     'full_read',    NULL),
  ('domain-legal',          'role-coo',     'full_read',    NULL),
  ('domain-knowledge',      'role-coo',     'full_read',    NULL),
  -- Sales Manager: write revenue, partial read people
  ('domain-revenue',        'role-sales-mgr', 'write',        NULL),
  ('domain-people',         'role-sales-mgr', 'partial_read', 'team members only'),
  ('domain-communications', 'role-sales-mgr', 'full_read',    NULL),
  ('domain-product',        'role-sales-mgr', 'partial_read', 'feature requests'),
  -- Sales Rep: write revenue (own deals), read communications
  ('domain-revenue',        'role-sales-rep', 'write',        'own deals and accounts'),
  ('domain-communications', 'role-sales-rep', 'partial_read', 'own conversations'),
  -- CS Manager: partial read revenue, write operations (support)
  ('domain-revenue',        'role-cs-mgr',  'partial_read', 'renewal pipeline only'),
  ('domain-operations',     'role-cs-mgr',  'write',        NULL),
  ('domain-communications', 'role-cs-mgr',  'full_read',    NULL),
  ('domain-product',        'role-cs-mgr',  'partial_read', 'usage and health'),
  -- CS Rep
  ('domain-operations',     'role-cs-rep',  'write',        'own tickets'),
  ('domain-communications', 'role-cs-rep',  'partial_read', 'own conversations'),
  -- RevOps
  ('domain-revenue',        'role-revops',  'full_read',    NULL),
  ('domain-finance',        'role-revops',  'partial_read', 'ARR and forecasting'),
  -- HR Manager / Director
  ('domain-people',         'role-hr-mgr',     'write',     NULL),
  ('domain-people',         'role-hr-director','write',      NULL),
  ('domain-operations',     'role-hr-director','partial_read',NULL),
  -- Engineering Manager
  ('domain-product',        'role-eng-mgr',  'full_read',   NULL),
  ('domain-operations',     'role-eng-mgr',  'write',       NULL),
  ('domain-platform',       'role-eng-mgr',  'write',       NULL),
  -- Engineer
  ('domain-product',        'role-engineer', 'partial_read', 'assigned projects'),
  ('domain-operations',     'role-engineer', 'write',        'own issues'),
  ('domain-platform',       'role-engineer', 'full_read',    NULL),
  -- Product Manager
  ('domain-product',        'role-product-mgr', 'write',       NULL),
  ('domain-revenue',        'role-product-mgr', 'partial_read', 'feature-related pipeline'),
  ('domain-operations',     'role-product-mgr', 'full_read',    NULL),
  ('domain-knowledge',      'role-product-mgr', 'write',        NULL),
  -- Marketing Manager
  ('domain-revenue',        'role-marketing-mgr', 'partial_read', 'campaign attribution'),
  ('domain-communications', 'role-marketing-mgr', 'write',        NULL),
  ('domain-knowledge',      'role-marketing-mgr', 'write',        NULL),
  -- Finance Manager
  ('domain-finance',        'role-finance-mgr',  'write',       NULL),
  ('domain-revenue',        'role-finance-mgr',  'partial_read','ARR and bookings'),
  -- Legal Ops
  ('domain-legal',          'role-legal-ops',    'write',       NULL),
  ('domain-finance',        'role-legal-ops',    'partial_read','contract values'),
  -- IT Admin
  ('domain-platform',       'role-it-admin',     'write',       NULL),
  ('domain-knowledge',      'role-it-admin',     'partial_read', NULL),
  -- Recruiter
  ('domain-people',         'role-recruiter',    'write',       'candidates only'),
  -- Platform Admin
  ('domain-platform',       'role-platform-admin', 'write',     NULL),
  ('domain-revenue',        'role-platform-admin', 'full_read', NULL),
  ('domain-people',         'role-platform-admin', 'full_read', NULL),
  ('domain-product',        'role-platform-admin', 'full_read', NULL),
  ('domain-operations',     'role-platform-admin', 'full_read', NULL),
  ('domain-finance',        'role-platform-admin', 'full_read', NULL),
  ('domain-legal',          'role-platform-admin', 'full_read', NULL),
  ('domain-communications', 'role-platform-admin', 'full_read', NULL),
  ('domain-knowledge',      'role-platform-admin', 'full_read', NULL),
  -- Viewer: read-only on everything
  ('domain-revenue',        'role-viewer', 'partial_read', NULL),
  ('domain-people',         'role-viewer', 'partial_read', NULL),
  ('domain-product',        'role-viewer', 'partial_read', NULL),
  ('domain-operations',     'role-viewer', 'partial_read', NULL),
  ('domain-finance',        'role-viewer', 'partial_read', NULL),
  ('domain-legal',          'role-viewer', 'partial_read', NULL),
  ('domain-communications', 'role-viewer', 'partial_read', NULL),
  ('domain-knowledge',      'role-viewer', 'partial_read', NULL),
  ('domain-platform',       'role-viewer', 'partial_read', NULL),
  -- Designer
  ('domain-product',        'role-designer', 'full_read',    NULL),
  ('domain-knowledge',      'role-designer', 'write',        NULL)
ON CONFLICT (business_domain_id, org_role_id) DO NOTHING;

-- ─── Domain → Workbench Bindings ───────────────────────────────────────────
-- Maps business domains to existing workbench definitions so the frontend
-- projection chain is complete.

INSERT INTO product.domain_workbench_bindings (business_domain_id, workbench_key, entity_types, capability_keys, sort_order) VALUES
  ('domain-revenue',        'founder',          ARRAY['Organization','Objective','Outcome','Signal'],                         ARRAY['overview.read','executive-signals.read','strategy.update'], 1),
  ('domain-revenue',        'sales',            ARRAY['Organization','Person','Project','Outcome','Signal','Conversation'],   ARRAY['qualify-lead','create-opportunity','send_email'],           2),
  ('domain-revenue',        'customer_success', ARRAY['Organization','Person','Outcome','Signal','Conversation','Knowledge'], ARRAY['renewal.read','adoption.read','health.update'],            3),
  ('domain-revenue',        'marketing',        ARRAY['Organization','Project','Outcome','Knowledge','Signal'],               ARRAY['campaign.create','attribution.read','content.publish'],     4),
  ('domain-people',         'operations',       ARRAY['Organization','Process','Team','Policy'],                              ARRAY['process.run'],                                             1),
  ('domain-product',        'engineering',      ARRAY['Project','Process','Decision','Outcome','Signal','Knowledge'],         ARRAY['incident.create','deployment.read','repository.read'],      1),
  ('domain-operations',     'operations',       ARRAY['Organization','Process','Policy','Decision','Team','Asset'],           ARRAY['process.run','compliance.read','vendor.manage'],            1),
  ('domain-finance',        'finance',          ARRAY['Organization','Outcome','Decision','Policy','Asset','Knowledge'],      ARRAY['invoice.read','arr.read','collection.action'],              1),
  ('domain-legal',          'operations',       ARRAY['Policy','Decision','Knowledge'],                                       ARRAY['compliance.read'],                                         2),
  ('domain-communications', 'personal',         ARRAY['Person','Conversation','Memory'],                                      ARRAY['memory.capture','calendar.sync'],                          1),
  ('domain-knowledge',      'personal',         ARRAY['Knowledge','Memory','Project'],                                        ARRAY['memory.capture','task.create'],                            2),
  ('domain-platform',       'engineering',      ARRAY['Project','Process','Signal','Asset'],                                  ARRAY['deployment.read','repository.read'],                       2)
ON CONFLICT (business_domain_id, workbench_key) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════════════════════
-- CUSTOMER ZERO ACTIVATIONS — basic connector categories for dogfood
-- ═══════════════════════════════════════════════════════════════════════════════

-- Activate the core app categories for Customer Zero
SELECT platform.activate_app_category('iw-customer-zero', 'cat-crm');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-comms-email');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-comms-chat');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-knowledge-docs');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-project-tracking');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-support');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-product-analytics');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-devops');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-observability');
SELECT platform.activate_app_category('iw-customer-zero', 'cat-finance-billing');

-- Provision founder users into platform.tenant_users with lifecycle
INSERT INTO platform.tenant_users (
  tenant_id, external_user_id, email, name, org_role_id, department, title,
  seniority, lifecycle_state, onboarded_at
) VALUES
  ('iw-customer-zero', 'user-nirmal-cz', 'nirmal@spineworkspace.ai', 'Nirmal Prince',
   'role-founder', 'bizops', 'Founder & CEO', 'founder', 'active', now()),
  ('iw-customer-zero', 'user-connect-cz', 'connect@spineworkspace.ai', 'SpineWorkspace Connect',
   'role-platform-admin', 'platform', 'Platform Service Account', 'ic', 'active', now())
ON CONFLICT (tenant_id, email) DO NOTHING;

-- Assign roles to founder users
INSERT INTO platform.user_role_assignments (tenant_id, user_id, org_role_id, is_primary, granted_by)
SELECT
  tu.tenant_id,
  tu.id,
  tu.org_role_id,
  true,
  'system'
FROM platform.tenant_users tu
WHERE tu.tenant_id = 'iw-customer-zero'
  AND tu.email IN ('nirmal@spineworkspace.ai', 'connect@spineworkspace.ai')
ON CONFLICT (tenant_id, user_id, org_role_id) DO NOTHING;

-- Recompute RBAC for founder users
DO $$
DECLARE
  v_user RECORD;
BEGIN
  FOR v_user IN
    SELECT id FROM platform.tenant_users
    WHERE tenant_id = 'iw-customer-zero'
  LOOP
    PERFORM platform.recompute_user_domain_access('iw-customer-zero', v_user.id);
  END LOOP;
END;
$$;
