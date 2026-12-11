-- =============================================================================
-- 081_neon_workbench_spine_v1_seed.sql
--
-- Seed data for customer-zero workbench readiness in Neon Postgres:
--   - Tenant platform configuration
--   - Source connections (gmail, notion, stripe, salesforce, slack, google_calendar)
--   - Governed capabilities
--   - Canonical entities across the 16 root types with complete operational fields
--   - Canonical relationships
--   - Operational evidence (emails with sender/recipient/body/attachments,
--     chats with channel/user/reactions, invoices with line items)
--   - Operational activities & meetings (with calendar times, attendees, URLs)
--   - Sample governance requests
--   - Rebuildable embedding models
--
-- Idempotent: safe to re-apply.
-- =============================================================================

INSERT INTO platform.tenants (
  tenant_id, name, slug, status, billing_tier, isolation_tier, primary_region,
  settings, feature_flags, storage_mode, active_workbench_profile
) VALUES (
  'iw-customer-zero',
  'SpineWorkspace Customer Zero',
  'customer-zero',
  'active',
  'enterprise',
  'dedicated_schema',
  'us-east-1',
  '{"organization_kind":"b2b_saas","primary_domain":"spineworkspace.ai","seed_version":"v1.1"}'::jsonb,
  '{"neon_spine":true,"workbench_overview":true,"knowledge_search":true,"operational_views":true}'::jsonb,
  'neon_canonical',
  'executive'
)
ON CONFLICT (tenant_id) DO UPDATE SET
  name = EXCLUDED.name,
  settings = platform.tenants.settings || EXCLUDED.settings,
  feature_flags = platform.tenants.feature_flags || EXCLUDED.feature_flags,
  active_workbench_profile = EXCLUDED.active_workbench_profile,
  updated_at = now();

INSERT INTO platform.source_connections (
  tenant_id, provider, connection_ref, status, scopes, supported_capabilities, health, metadata, last_synced_at
) VALUES
  ('iw-customer-zero', 'gmail', 'conn_gmail_cz', 'active', ARRAY['mail.read', 'mail.send'], ARRAY['gmail.message.send', 'gmail.thread.read'], 'healthy', '{"account":"founder@spineworkspace.ai"}'::jsonb, now()),
  ('iw-customer-zero', 'notion', 'conn_notion_cz', 'active', ARRAY['pages.read', 'pages.write'], ARRAY['notion.page.read'], 'healthy', '{"workspace":"SpineWorkspace HQ"}'::jsonb, now()),
  ('iw-customer-zero', 'stripe', 'conn_stripe_cz', 'active', ARRAY['invoices.read', 'customers.read'], ARRAY['stripe.invoice.read'], 'healthy', '{"livemode":false}'::jsonb, now()),
  ('iw-customer-zero', 'salesforce', 'conn_salesforce_cz', 'active', ARRAY['api', 'refresh_token'], ARRAY['salesforce.account.update'], 'healthy', '{"instance_url":"https://spineworkspace.my.salesforce.com"}'::jsonb, now()),
  ('iw-customer-zero', 'slack', 'conn_slack_cz', 'active', ARRAY['channels.read', 'chat.write'], ARRAY['slack.message.send'], 'healthy', '{"team_name":"SpineWorkspace"}'::jsonb, now()),
  ('iw-customer-zero', 'google_calendar', 'conn_gcal_cz', 'active', ARRAY['calendar.read', 'calendar.events'], ARRAY['calendar.event.create'], 'healthy', '{"calendar_id":"primary"}'::jsonb, now())
ON CONFLICT (tenant_id, provider, connection_ref) DO UPDATE SET
  status = EXCLUDED.status, scopes = EXCLUDED.scopes, supported_capabilities = EXCLUDED.supported_capabilities,
  health = EXCLUDED.health, metadata = EXCLUDED.metadata, last_synced_at = EXCLUDED.last_synced_at, updated_at = now();

INSERT INTO platform.capabilities (tenant_id, capability_key, provider, operation, governance_mode, input_schema, output_schema)
VALUES
  ('iw-customer-zero', 'entity.read', 'spine', 'read', 'read_only', '{}'::jsonb, '{"type":"object"}'::jsonb),
  ('iw-customer-zero', 'knowledge.search', 'knowledge', 'search', 'read_only', '{"query":"string"}'::jsonb, '{"results":"array"}'::jsonb),
  ('iw-customer-zero', 'tasks.update', 'spine', 'update_activity', 'approval_required', '{"activity_id":"uuid","patch":"object"}'::jsonb, '{"activity":"object"}'::jsonb),
  ('iw-customer-zero', 'salesforce.account.update', 'salesforce', 'update', 'approval_required', '{"account":"object"}'::jsonb, '{"record":"object"}'::jsonb),
  ('iw-customer-zero', 'gmail.message.send', 'gmail', 'send', 'approval_required', '{"message":"object"}'::jsonb, '{"message_id":"string"}'::jsonb)
ON CONFLICT (tenant_id, capability_key, version) DO UPDATE SET
  governance_mode = EXCLUDED.governance_mode, input_schema = EXCLUDED.input_schema,
  output_schema = EXCLUDED.output_schema, updated_at = now();

-- Current canonical entities with concrete business fields
SELECT spine.write_entity('iw-customer-zero', 'org_spineworkspace', 'Organization', 'SpineWorkspace', 'active', 'BIZOPS', 'saas',
  '{"visibility":"tenant"}'::jsonb,
  '{"summary":"Customer Zero organization running the SpineWorkspace workbench.","company_name":"SpineWorkspace","domain":"spineworkspace.ai","industry":"SaaS","arr":2400000,"mrr":200000,"employee_count":45,"health_score":84,"health_band":"Green","risk_tier":"LOW"}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'org_acme_corp', 'Organization', 'Acme Global Enterprises', 'active', 'BIZOPS', 'saas',
  '{"visibility":"tenant"}'::jsonb,
  '{"summary":"Key enterprise customer up for $240K renewal with expansion opportunities.","company_name":"Acme Global Enterprises","domain":"acme.com","industry":"Enterprise Software","arr":240000,"mrr":20000,"employee_count":1200,"health_score":68,"health_band":"Yellow","risk_tier":"MEDIUM"}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'wsp_customer_zero', 'Workspace', 'Customer Zero Workbench', 'active', 'BIZOPS', 'saas',
  '{"visibility":"tenant"}'::jsonb,
  '{"summary":"Cross-functional operating surface for the SpineWorkspace team."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'usr_nirmal', 'Person', 'Nirmal', 'active', 'BIZOPS', 'saas',
  '{"visibility":"tenant"}'::jsonb,
  '{"first_name":"Nirmal","last_name":"Founder","email":"nirmal@spineworkspace.ai","role":"Founder","department":"Leadership"}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'usr_sarah_chen', 'Person', 'Sarah Chen', 'active', 'CUSTOMER_SUCCESS', 'saas',
  '{"visibility":"tenant"}'::jsonb,
  '{"first_name":"Sarah","last_name":"Chen","email":"sarah.chen@acme.com","title":"VP of Operations","department":"Operations","phone":"+1-415-555-0199"}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'team_platform', 'Team', 'Platform Team', 'active', 'ENGINEERING', 'saas',
  '{}'::jsonb, '{"summary":"Owns activation, integrations and the governed capability fabric."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'proc_activation', 'Process', 'Customer activation', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Connect, normalize, store, compose, approve and sync work."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'prj_neon_spine', 'Project', 'Neon Spine v1 activation', 'active', 'ENGINEERING', 'saas',
  '{}'::jsonb, '{"summary":"Bring the canonical Postgres Spine, Workbench and Knowledge path online.","progress":65}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'obj_operational_workbench', 'Objective', 'Run daily work from one operational Workbench', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Replace isolated dashboard views with governed interactive work."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'out_activation_ready', 'Outcome', 'Customer Zero activation readiness', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Canonical data, context and actions are available to the workbench.","score":0.72}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":0.9}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'out_acme_renewal', 'Outcome', 'Acme Global 2026 Enterprise Renewal', 'active', 'SALES', 'saas',
  '{"visibility":"tenant"}'::jsonb,
  '{"deal_name":"Acme Global 2026 Enterprise Renewal","amount":240000,"amount_usd":240000,"currency":"USD","stage":"negotiation","probability":75,"expected_close_date":"2026-09-30","assigned_to":"usr_nirmal"}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'ast_q3_renewal_playbook', 'Asset', 'Q3 renewal playbook', 'active', 'CUSTOMER_SUCCESS', 'saas',
  '{}'::jsonb, '{"summary":"Evidence-backed renewal playbook and recovery guidance."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'knw_activation_doctrine', 'Knowledge', 'Activation and workbench doctrine', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Spine is truth; continuity and knowledge inform work; a Twin never executes without approval."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'dec_neon_spine', 'Decision', 'Use Neon Spine database as canonical Postgres store', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Legacy tables remain isolated; all new canonical state is written into contract-aligned schemas."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'pol_twin_approval', 'Policy', 'Twin approval gate', 'active', 'GOVERNANCE', 'saas',
  '{}'::jsonb, '{"summary":"The Twin may prepare and recommend; it cannot perform source-system writes without approval."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'cap_tasks_update', 'Capability', 'Update task', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Updates canonical work and queues governed source synchronization when necessary."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'sig_renewal_risk', 'Signal', 'Renewal risk requires attention', 'active', 'CUSTOMER_SUCCESS', 'saas',
  '{}'::jsonb, '{"summary":"A high-value renewal requires a recovery plan before the next executive review.","severity":"high","score":0.84}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":0.84}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'mem_activation_context', 'Memory', 'Activation context', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"The founder prioritizes one operational workbench over a static dashboard."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":0.96}'::jsonb, 'system', 'seed');

SELECT spine.write_entity('iw-customer-zero', 'conv_founder_activation', 'Conversation', 'Founder activation conversation', 'active', 'BIZOPS', 'saas',
  '{}'::jsonb, '{"summary":"Design conversation covering user work, source-system synchronization, context and memory."}'::jsonb,
  '{}'::jsonb, '{"source":"demo_seed","confidence":1}'::jsonb, 'system', 'seed');

INSERT INTO spine.relationships (
  tenant_id, source_canonical_id, source_type, target_canonical_id, target_type, relationship_type, confidence, metadata, created_by
)
SELECT 'iw-customer-zero', v.source_id, v.source_type, v.target_id, v.target_type, v.relationship_type, v.confidence, v.metadata, 'seed'
FROM (VALUES
  ('org_spineworkspace', 'Organization', 'wsp_customer_zero', 'Workspace', 'owns', 1.000::numeric, '{}'::jsonb),
  ('org_acme_corp', 'Organization', 'out_acme_renewal', 'Outcome', 'has_deal', 1.000::numeric, '{}'::jsonb),
  ('org_acme_corp', 'Organization', 'usr_sarah_chen', 'Person', 'employs', 1.000::numeric, '{}'::jsonb),
  ('usr_nirmal', 'Person', 'team_platform', 'Team', 'belongs_to', 1.000::numeric, '{}'::jsonb),
  ('team_platform', 'Team', 'prj_neon_spine', 'Project', 'owns', 1.000::numeric, '{}'::jsonb),
  ('prj_neon_spine', 'Project', 'obj_operational_workbench', 'Objective', 'advances', 1.000::numeric, '{}'::jsonb),
  ('obj_operational_workbench', 'Objective', 'out_activation_ready', 'Outcome', 'measured_by', 0.900::numeric, '{}'::jsonb),
  ('ast_q3_renewal_playbook', 'Asset', 'knw_activation_doctrine', 'Knowledge', 'informs', 0.900::numeric, '{}'::jsonb),
  ('dec_neon_spine', 'Decision', 'pol_twin_approval', 'Policy', 'governed_by', 1.000::numeric, '{}'::jsonb),
  ('cap_tasks_update', 'Capability', 'pol_twin_approval', 'Policy', 'constrained_by', 1.000::numeric, '{}'::jsonb),
  ('sig_renewal_risk', 'Signal', 'ast_q3_renewal_playbook', 'Asset', 'informs', 0.840::numeric, '{}'::jsonb),
  ('mem_activation_context', 'Memory', 'conv_founder_activation', 'Conversation', 'derived_from', 0.960::numeric, '{}'::jsonb)
) AS v(source_id, source_type, target_id, target_type, relationship_type, confidence, metadata)
WHERE NOT EXISTS (
  SELECT 1 FROM spine.relationships r
  WHERE r.tenant_id = 'iw-customer-zero' AND r.source_canonical_id = v.source_id
    AND r.target_canonical_id = v.target_id AND r.relationship_type = v.relationship_type AND r.valid_until IS NULL
);

-- Operational Evidence with Complete Business Payloads
INSERT INTO spine.evidence (
  tenant_id, canonical_id, evidence_type, title, excerpt, source_provider, source_reference, storage_provider, storage_key, mime_type, metadata
) VALUES
  (
    'iw-customer-zero',
    'sig_renewal_risk',
    'email',
    'Urgent: Renewal Timeline & Pricing Discussion for Q3',
    'Hi Nirmal, we reviewed the proposal. Before executive sign-off next Tuesday, we need clarification on SLA terms and user volume pricing.',
    'gmail',
    'thread_acme_renewal_092026',
    'r2',
    'evidence/emails/thread_acme_renewal_092026.eml',
    'message/rfc822',
    '{
      "sender_name": "Sarah Chen",
      "sender_email": "sarah.chen@acme.com",
      "recipient_emails": ["nirmal@spineworkspace.ai", "team@spineworkspace.ai"],
      "cc_emails": ["procurement@acme.com"],
      "subject": "Urgent: Renewal Timeline & Pricing Discussion for Q3",
      "preview": "Hi Nirmal, we reviewed the proposal. Before executive sign-off next Tuesday, we need clarification on SLA terms.",
      "body": "Hi Nirmal,\n\nWe reviewed the latest proposal for our enterprise contract renewal ($240,000 ARR). Before our VP of Engineering signs off next Tuesday, we need clarification on two items:\n1. Dedicated SLA response times for Tier-1 outage tickets.\n2. Tiered volume pricing for an additional 25 workspace seats.\n\nPlease find our procurement review redlines attached.\n\nBest regards,\nSarah Chen\nVP Operations, Acme Global",
      "attachments": [
        {"filename": "Acme_Renewal_Redlines_v2.pdf", "size_bytes": 245100, "content_type": "application/pdf"}
      ],
      "has_attachments": true,
      "thread_id": "thread_acme_renewal_092026",
      "folder": "inbox",
      "is_read": true,
      "is_starred": true,
      "freshness_minutes": 15
    }'::jsonb
  ),
  (
    'iw-customer-zero',
    'sig_renewal_risk',
    'message',
    '#customer-success: Acme renewal SLA escalation',
    'Sarah from Acme flagged SLA redlines in email today. Can we jump on a quick huddle before our 3pm sync?',
    'slack',
    'slack-msg-acme-001',
    NULL,
    NULL,
    'text/plain',
    '{
      "channel_id": "C05XYZ123",
      "channel_name": "customer-success",
      "user_id": "U01ABC789",
      "user_name": "Alex Rivera",
      "user_email": "alex.rivera@spineworkspace.ai",
      "content": "Sarah from Acme flagged SLA redlines in email today. Can we jump on a quick huddle before our 3pm sync? Renewal is $240K at risk.",
      "reactions": [
        {"name": "eyes", "count": 4},
        {"name": "white_check_mark", "count": 2}
      ],
      "thread_id": "thread_slack_acme_esc",
      "freshness_minutes": 25
    }'::jsonb
  ),
  (
    'iw-customer-zero',
    'knw_activation_doctrine',
    'document',
    'Activation and workbench doctrine',
    'The workbench is one interactive surface; the Spine is truth and the Twin requires approval to act.',
    'notion',
    'demo-activation-doctrine',
    'r2',
    'knowledge/demo/activation-doctrine.md',
    'text/markdown',
    '{"freshness_minutes":60}'::jsonb
  ),
  (
    'iw-customer-zero',
    'out_activation_ready',
    'invoice',
    'Customer Zero platform invoice INV-2026-0842',
    'Itemized billing invoice for Enterprise Platform subscription and dedicated MCP Pool replicas.',
    'stripe',
    'in_demo_customer_zero',
    'r2',
    'billing/demo/invoice_2026_0842.pdf',
    'application/pdf',
    '{
      "invoice_number": "INV-2026-0842",
      "amount": 20000.00,
      "amount_cents": 2000000,
      "currency": "USD",
      "status": "paid",
      "due_at": "2026-09-01T00:00:00Z",
      "paid_at": "2026-08-28T16:35:00Z",
      "line_items": [
        {"description": "SpineWorkspace Enterprise Platform Subscription - 100 Seats", "quantity": 1, "unit_price": 15000.00, "amount": 15000.00},
        {"description": "Dedicated High-Throughput MCP Pool Replicas", "quantity": 2, "unit_price": 2500.00, "amount": 5000.00}
      ],
      "freshness_minutes": 15
    }'::jsonb
  )
ON CONFLICT DO NOTHING;

-- Operational Activities & Meetings with Full Calendar Data
INSERT INTO spine.activities (
  id, tenant_id, activity_type, title, description, status, priority, due_at, assigned_to, related_canonical_id, source_provider, source_reference, sync_state, metadata
) VALUES
  ('10000000-0000-4000-8000-000000000001', 'iw-customer-zero', 'task', 'Review renewal recovery plan', 'Prepare the evidence-backed recovery plan before the executive review.', 'todo', 'critical', now() + interval '1 day', 'usr_nirmal', 'sig_renewal_risk', 'spineworkspace', NULL, 'local_only', '{"category":"renewal","effort":"45 min","impact":"Protect $240K renewal"}'::jsonb),
  ('10000000-0000-4000-8000-000000000002', 'iw-customer-zero', 'task', 'Connect the Customer Zero projection', 'Verify the Workbench reads canonical Neon state through the Gateway.', 'in_progress', 'high', now() + interval '2 days', 'usr_nirmal', 'prj_neon_spine', 'spineworkspace', NULL, 'local_only', '{"category":"technical","effort":"2 hrs","impact":"Live operating surface"}'::jsonb),
  ('10000000-0000-4000-8000-000000000003', 'iw-customer-zero', 'task', 'Approve Salesforce account update', 'Review the prepared source-system change before it can be synchronized.', 'review', 'high', now() + interval '3 days', 'usr_nirmal', 'cap_tasks_update', 'salesforce', '001-demo', 'pending_sync', '{"category":"approval","effort":"10 min","impact":"Keep CRM current"}'::jsonb),
  ('10000000-0000-4000-8000-000000000004', 'iw-customer-zero', 'task', 'Publish activation doctrine', 'Promote approved activation guidance to the shared knowledge surface.', 'done', 'medium', now() - interval '1 day', 'usr_nirmal', 'knw_activation_doctrine', 'notion', 'demo-activation-doctrine', 'synced', '{"category":"knowledge","effort":"30 min","impact":"Shared operating context"}'::jsonb),
  ('10000000-0000-4000-8000-000000000005', 'iw-customer-zero', 'meeting', 'Acme Global Executive Renewal Alignment', 'Review contract redlines, SLA terms, and confirm timeline with Sarah Chen.', 'scheduled', 'critical', now() + interval '4 hours', 'usr_nirmal', 'out_acme_renewal', 'google_calendar', 'gcal_event_acme_01', 'synced', '{
    "start_time": "2026-09-05T14:00:00Z",
    "end_time": "2026-09-05T14:30:00Z",
    "duration_minutes": 30,
    "meeting_url": "https://meet.google.com/abc-defg-hij",
    "organizer": "nirmal@spineworkspace.ai",
    "attendees": [
      {"name": "Nirmal", "email": "nirmal@spineworkspace.ai", "response_status": "accepted"},
      {"name": "Sarah Chen", "email": "sarah.chen@acme.com", "response_status": "accepted"},
      {"name": "Alex Rivera", "email": "alex.rivera@spineworkspace.ai", "response_status": "tentative"}
    ]
  }'::jsonb)
ON CONFLICT (id) DO UPDATE SET
  title = EXCLUDED.title, description = EXCLUDED.description, status = EXCLUDED.status,
  priority = EXCLUDED.priority, due_at = EXCLUDED.due_at, metadata = EXCLUDED.metadata,
  updated_at = now();

INSERT INTO platform.governance_requests (
  id, tenant_id, capability_key, subject_kind, subject_id, requested_by, request_payload, decision
) VALUES (
  '20000000-0000-4000-8000-000000000001', 'iw-customer-zero', 'salesforce.account.update', 'activity',
  '10000000-0000-4000-8000-000000000003', 'usr_nirmal',
  '{"summary":"Update the source CRM account once the recovery plan is approved."}'::jsonb, 'pending'
)
ON CONFLICT (id) DO UPDATE SET request_payload = EXCLUDED.request_payload;

INSERT INTO knowledge.embedding_models (model_key, dimensions, provider, purpose)
VALUES
  ('text-embedding-3-small', 1536, 'openai-compatible', 'semantic_retrieval'),
  ('bge-base-en-v1.5', 1536, 'cloudflare-workers-ai', 'semantic_retrieval')
ON CONFLICT (model_key) DO UPDATE SET dimensions = EXCLUDED.dimensions, provider = EXCLUDED.provider, purpose = EXCLUDED.purpose;
