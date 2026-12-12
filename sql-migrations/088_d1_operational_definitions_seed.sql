-- =============================================================================
-- 088_d1_operational_definitions_seed.sql
--
-- Seeds Cloudflare D1 with comprehensive operational business field definitions,
-- projection fields, and connector mappings for canonical operational objects:
--   - SaaS Organization (Account)
--   - Sales Opportunity (Deal)
--   - Customer Contact (Person)
--   - Communication Email
--   - Team Chat (Slack/Teams)
--   - Financial Invoice (Stripe/QuickBooks)
--   - Meeting (Google Calendar/Zoom)
-- =============================================================================

-- 1. SaaS Organization / Account Operational Definition
INSERT INTO spine_operational_definitions (
    id, tenant_id, root_concept, category_key, category_type, display_name, description,
    fields_json, relationships_json, connector_mappings_json, governance_rules_json,
    memory_categories_json, projection_fields_json, created_at, updated_at, effective_from
) VALUES (
    'opdef_saas_org_001',
    NULL,
    'Organization',
    'saas',
    'industry',
    'SaaS Account',
    'SaaS enterprise customer or prospect account with ARR, health score, and seat metrics',
    '[
        {"name":"company_name","data_type":"string","required":true,"description":"Legal company name"},
        {"name":"domain","data_type":"string","required":true,"description":"Primary corporate web domain"},
        {"name":"industry","data_type":"string","required":false,"description":"Industry classification"},
        {"name":"employee_count","data_type":"integer","required":false,"description":"Reported employee headcount"},
        {"name":"arr","data_type":"number","required":false,"description":"Annual Recurring Revenue (USD)"},
        {"name":"mrr","data_type":"number","required":false,"description":"Monthly Recurring Revenue (USD)"},
        {"name":"health_score","data_type":"number","required":false,"description":"Account health score (0-100)"},
        {"name":"health_band","data_type":"string","required":false,"description":"Green, Yellow, or Red"},
        {"name":"risk_tier","data_type":"string","required":false,"description":"Risk tier (LOW, MEDIUM, HIGH, CRITICAL)"}
    ]',
    '[{"target_concept":"Person","relationship_type":"employs"},{"target_concept":"Outcome","relationship_type":"has_deal"},{"target_concept":"Asset","relationship_type":"has_invoice"}]',
    '[{"provider":"salesforce","object_type":"Account","field_map":{"company_name":"Name","domain":"Website","arr":"AnnualRevenue","industry":"Industry"}},{"provider":"hubspot","object_type":"company","field_map":{"company_name":"name","domain":"domain","arr":"annualrevenue","industry":"industry"}}]',
    '{"immutable_base_fields":["company_name","domain"],"require_owner":true}',
    '["account_expansion","renewal_risk","executive_sponsorship","technical_blocker"]',
    '["company_name","domain","arr","health_score","health_band","risk_tier"]',
    strftime('%s', 'now'), strftime('%s', 'now'), strftime('%s', 'now')
) ON CONFLICT(id) DO UPDATE SET
    fields_json = EXCLUDED.fields_json,
    relationships_json = EXCLUDED.relationships_json,
    connector_mappings_json = EXCLUDED.connector_mappings_json,
    projection_fields_json = EXCLUDED.projection_fields_json,
    updated_at = strftime('%s', 'now');

-- 2. Customer Contact Operational Definition
INSERT INTO spine_operational_definitions (
    id, tenant_id, root_concept, category_key, category_type, display_name, description,
    fields_json, relationships_json, connector_mappings_json, governance_rules_json,
    memory_categories_json, projection_fields_json, created_at, updated_at, effective_from
) VALUES (
    'opdef_cs_person_001',
    NULL,
    'Person',
    'CUSTOMER_SUCCESS',
    'department',
    'Customer Contact',
    'External contact at customer organization with role, email, phone, and communication history',
    '[
        {"name":"first_name","data_type":"string","required":true,"description":"Given name"},
        {"name":"last_name","data_type":"string","required":true,"description":"Family name"},
        {"name":"email","data_type":"string","required":true,"description":"Corporate email address"},
        {"name":"phone","data_type":"string","required":false,"description":"Direct or mobile phone number"},
        {"name":"title","data_type":"string","required":false,"description":"Job title or function"},
        {"name":"department","data_type":"string","required":false,"description":"Customer department"},
        {"name":"is_primary","data_type":"boolean","required":false,"description":"Whether contact is primary account owner"}
    ]',
    '[{"target_concept":"Organization","relationship_type":"works_at"}]',
    '[{"provider":"salesforce","object_type":"Contact","field_map":{"first_name":"FirstName","last_name":"LastName","email":"Email","phone":"Phone","title":"Title"}},{"provider":"hubspot","object_type":"contact","field_map":{"first_name":"firstname","last_name":"lastname","email":"email","phone":"phone","title":"jobtitle"}}]',
    '{"pii_fields":["email","phone"]}',
    '["stakeholder_sentiment","decision_maker","champion","churn_signal"]',
    '["first_name","last_name","email","title","phone"]',
    strftime('%s', 'now'), strftime('%s', 'now'), strftime('%s', 'now')
) ON CONFLICT(id) DO UPDATE SET
    fields_json = EXCLUDED.fields_json,
    relationships_json = EXCLUDED.relationships_json,
    connector_mappings_json = EXCLUDED.connector_mappings_json,
    projection_fields_json = EXCLUDED.projection_fields_json,
    updated_at = strftime('%s', 'now');

-- 3. Sales Opportunity / Deal Operational Definition
INSERT INTO spine_operational_definitions (
    id, tenant_id, root_concept, category_key, category_type, display_name, description,
    fields_json, relationships_json, connector_mappings_json, governance_rules_json,
    memory_categories_json, projection_fields_json, created_at, updated_at, effective_from
) VALUES (
    'opdef_sales_deal_001',
    NULL,
    'Outcome',
    'SALES',
    'department',
    'Sales Deal / Opportunity',
    'Revenue pipeline opportunity tracking stage, amount, probability, and projected close date',
    '[
        {"name":"deal_name","data_type":"string","required":true,"description":"Deal title"},
        {"name":"amount","data_type":"number","required":true,"description":"Deal value"},
        {"name":"amount_usd","data_type":"number","required":false,"description":"Normalized USD deal amount"},
        {"name":"currency","data_type":"string","required":false,"description":"ISO currency code (USD, EUR, GBP)"},
        {"name":"stage","data_type":"string","required":true,"description":"Pipeline stage (prospect, qualification, proposal, negotiation, closed_won, closed_lost)"},
        {"name":"probability","data_type":"number","required":false,"description":"Win probability percentage (0-100)"},
        {"name":"expected_close_date","data_type":"date","required":false,"description":"Target close date"},
        {"name":"assigned_to","data_type":"string","required":false,"description":"Assigned account executive or rep"}
    ]',
    '[{"target_concept":"Organization","relationship_type":"for_account"},{"target_concept":"Person","relationship_type":"negotiated_by"}]',
    '[{"provider":"salesforce","object_type":"Opportunity","field_map":{"deal_name":"Name","amount":"Amount","stage":"StageName","expected_close_date":"CloseDate","probability":"Probability"}},{"provider":"hubspot","object_type":"deal","field_map":{"deal_name":"dealname","amount":"amount","stage":"dealstage","expected_close_date":"closedate"}}]',
    '{"forecast_lock":true}',
    '["pricing_concession","competitor_mention","budget_approval","timeline_shift"]',
    '["deal_name","amount","currency","stage","probability","expected_close_date","assigned_to"]',
    strftime('%s', 'now'), strftime('%s', 'now'), strftime('%s', 'now')
) ON CONFLICT(id) DO UPDATE SET
    fields_json = EXCLUDED.fields_json,
    relationships_json = EXCLUDED.relationships_json,
    connector_mappings_json = EXCLUDED.connector_mappings_json,
    projection_fields_json = EXCLUDED.projection_fields_json,
    updated_at = strftime('%s', 'now');

-- 4. Communication Email Operational Definition
INSERT INTO spine_operational_definitions (
    id, tenant_id, root_concept, category_key, category_type, display_name, description,
    fields_json, relationships_json, connector_mappings_json, governance_rules_json,
    memory_categories_json, projection_fields_json, created_at, updated_at, effective_from
) VALUES (
    'opdef_comm_email_001',
    NULL,
    'Asset',
    'COMMUNICATION',
    'domain',
    'Communication Email',
    'Inbound or outbound email thread with participants, subject, body content, and attachments',
    '[
        {"name":"sender_name","data_type":"string","required":false,"description":"Display name of the sender"},
        {"name":"sender_email","data_type":"string","required":true,"description":"Email address of the sender"},
        {"name":"recipient_emails","data_type":"array","required":true,"description":"List of recipient email addresses"},
        {"name":"cc_emails","data_type":"array","required":false,"description":"List of CC recipient email addresses"},
        {"name":"subject","data_type":"string","required":true,"description":"Email subject line"},
        {"name":"preview","data_type":"string","required":false,"description":"Snippet preview of email text"},
        {"name":"body","data_type":"string","required":true,"description":"Full plain text or sanitized HTML body"},
        {"name":"attachments","data_type":"array","required":false,"description":"Attached files with name and size"},
        {"name":"has_attachments","data_type":"boolean","required":false,"description":"Flag indicating attachment presence"},
        {"name":"thread_id","data_type":"string","required":false,"description":"Thread identifier linking related messages"},
        {"name":"is_read","data_type":"boolean","required":false,"description":"Read status"},
        {"name":"is_starred","data_type":"boolean","required":false,"description":"Starred or flagged status"}
    ]',
    '[{"target_concept":"Person","relationship_type":"sent_by"},{"target_concept":"Organization","relationship_type":"concerns_account"}]',
    '[{"provider":"gmail","object_type":"message","field_map":{"sender_email":"from","subject":"subject","body":"body","attachments":"attachments","thread_id":"threadId"}},{"provider":"outlook","object_type":"message","field_map":{"sender_email":"from","subject":"subject","body":"body","attachments":"attachments","thread_id":"conversationId"}}]',
    '{"allow_in_place_reply":true,"retention_days":365}',
    '["commitment_made","feature_request","customer_complaint","pricing_inquiry"]',
    '["sender_name","sender_email","subject","preview","has_attachments","is_read"]',
    strftime('%s', 'now'), strftime('%s', 'now'), strftime('%s', 'now')
) ON CONFLICT(id) DO UPDATE SET
    fields_json = EXCLUDED.fields_json,
    relationships_json = EXCLUDED.relationships_json,
    connector_mappings_json = EXCLUDED.connector_mappings_json,
    projection_fields_json = EXCLUDED.projection_fields_json,
    updated_at = strftime('%s', 'now');

-- 5. Financial Invoice Operational Definition
INSERT INTO spine_operational_definitions (
    id, tenant_id, root_concept, category_key, category_type, display_name, description,
    fields_json, relationships_json, connector_mappings_json, governance_rules_json,
    memory_categories_json, projection_fields_json, created_at, updated_at, effective_from
) VALUES (
    'opdef_finance_invoice_001',
    NULL,
    'Asset',
    'FINANCE',
    'department',
    'Financial Invoice',
    'Billing invoice with line items, total amount, payment status, and due date',
    '[
        {"name":"invoice_number","data_type":"string","required":true,"description":"Invoice identifier"},
        {"name":"amount","data_type":"number","required":true,"description":"Total amount due or paid"},
        {"name":"amount_cents","data_type":"integer","required":false,"description":"Total amount in currency smallest units"},
        {"name":"currency","data_type":"string","required":false,"description":"ISO currency code"},
        {"name":"status","data_type":"string","required":true,"description":"Invoice status (draft, open, paid, void, uncollectible)"},
        {"name":"due_at","data_type":"datetime","required":false,"description":"Due date"},
        {"name":"paid_at","data_type":"datetime","required":false,"description":"Date and time payment was recorded"},
        {"name":"line_items","data_type":"array","required":false,"description":"Itemized product and service lines"}
    ]',
    '[{"target_concept":"Organization","relationship_type":"billed_to"}]',
    '[{"provider":"stripe","object_type":"invoice","field_map":{"invoice_number":"number","amount":"total","currency":"currency","status":"status","due_at":"due_date","line_items":"lines.data"}},{"provider":"quickbooks","object_type":"Invoice","field_map":{"invoice_number":"DocNumber","amount":"TotalAmt","status":"Balance","due_at":"DueDate"}}]',
    '{"financial_audit_lock":true}',
    '["disputed_charge","delayed_payment","high_value_transaction"]',
    '["invoice_number","amount","currency","status","due_at","paid_at"]',
    strftime('%s', 'now'), strftime('%s', 'now'), strftime('%s', 'now')
) ON CONFLICT(id) DO UPDATE SET
    fields_json = EXCLUDED.fields_json,
    relationships_json = EXCLUDED.relationships_json,
    connector_mappings_json = EXCLUDED.connector_mappings_json,
    projection_fields_json = EXCLUDED.projection_fields_json,
    updated_at = strftime('%s', 'now');
