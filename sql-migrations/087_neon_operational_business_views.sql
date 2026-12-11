-- =============================================================================
-- 087_neon_operational_business_views.sql
--
-- Exposes strongly-typed operational business views on top of the canonical
-- Spine Postgres tables (spine.entities, spine.evidence, spine.activities).
--
-- Provides direct access to real business data fields without obscure JSONB
-- traversal:
--   - Emails: sender, recipient, subject, body, preview, attachments, thread
--   - Chats: channel, user, message content, reactions, attachments
--   - Deals: deal name, amount, stage, probability, close date
--   - Invoices: invoice number, amount, currency, status, due/paid dates
--   - Meetings: title, time, duration, meeting URL, attendees, organizer
--   - Accounts: company name, domain, ARR, MRR, health score, risk tier
--   - Tasks: title, status, priority, due date, assignee
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS spine;

-- ─── 1. Operational Emails View ──────────────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_emails AS
SELECT
    e.id AS evidence_id,
    e.tenant_id,
    e.canonical_id,
    COALESCE(e.metadata ->> 'sender_name', '') AS sender_name,
    COALESCE(e.metadata ->> 'sender_email', '') AS sender_email,
    COALESCE(
        ARRAY(SELECT jsonb_array_elements_text(e.metadata -> 'recipient_emails')),
        ARRAY[]::TEXT[]
    ) AS recipient_emails,
    COALESCE(
        ARRAY(SELECT jsonb_array_elements_text(e.metadata -> 'cc_emails')),
        ARRAY[]::TEXT[]
    ) AS cc_emails,
    COALESCE(e.metadata ->> 'subject', e.title) AS subject,
    COALESCE(e.metadata ->> 'preview', e.excerpt, '') AS preview,
    COALESCE(e.metadata ->> 'body', e.excerpt, '') AS body,
    COALESCE(e.metadata -> 'attachments', '[]'::jsonb) AS attachments,
    COALESCE((e.metadata ->> 'has_attachments')::boolean, jsonb_array_length(COALESCE(e.metadata -> 'attachments', '[]'::jsonb)) > 0) AS has_attachments,
    COALESCE(e.metadata ->> 'thread_id', e.source_reference, '') AS thread_id,
    COALESCE(e.metadata ->> 'folder', 'inbox') AS folder,
    COALESCE((e.metadata ->> 'is_read')::boolean, true) AS is_read,
    COALESCE((e.metadata ->> 'is_starred')::boolean, false) AS is_starred,
    e.source_provider,
    e.source_reference,
    e.captured_at AS received_at,
    e.created_at
FROM spine.evidence e
WHERE e.evidence_type = 'email';

-- ─── 2. Operational Chat Messages View ───────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_chats AS
SELECT
    e.id AS evidence_id,
    e.tenant_id,
    e.canonical_id,
    COALESCE(e.metadata ->> 'channel_id', '') AS channel_id,
    COALESCE(e.metadata ->> 'channel_name', e.title) AS channel_name,
    COALESCE(e.metadata ->> 'user_id', '') AS user_id,
    COALESCE(e.metadata ->> 'user_name', '') AS user_name,
    COALESCE(e.metadata ->> 'user_email', '') AS user_email,
    COALESCE(e.metadata ->> 'content', e.excerpt, '') AS content,
    COALESCE(e.metadata ->> 'thread_id', e.source_reference, '') AS thread_id,
    COALESCE(e.metadata -> 'reactions', '[]'::jsonb) AS reactions,
    COALESCE(e.metadata -> 'attachments', '[]'::jsonb) AS attachments,
    e.source_provider,
    e.source_reference,
    e.captured_at AS sent_at,
    e.created_at
FROM spine.evidence e
WHERE e.evidence_type = 'message';

-- ─── 3. Operational Deals View ───────────────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_deals AS
SELECT
    ent.id AS entity_uuid,
    ent.tenant_id,
    ent.canonical_id,
    COALESCE(ent.data ->> 'deal_name', ent.name, '') AS deal_name,
    COALESCE((ent.data ->> 'amount')::numeric, (ent.data ->> 'arr')::numeric, 0) AS amount,
    COALESCE((ent.data ->> 'amount_usd')::numeric, (ent.data ->> 'amount')::numeric, 0) AS amount_usd,
    COALESCE(ent.data ->> 'currency', 'USD') AS currency,
    COALESCE(ent.data ->> 'stage', 'prospect') AS stage,
    COALESCE((ent.data ->> 'probability')::numeric, 50) AS probability,
    (ent.data ->> 'expected_close_date')::date AS expected_close_date,
    COALESCE(ent.data ->> 'assigned_to', ent.data ->> 'owner', '') AS assigned_to,
    COALESCE(ent.provenance ->> 'source', ent.provenance ->> 'source_system', 'crm') AS source_provider,
    ent.valid_from,
    ent.created_at,
    ent.updated_at
FROM spine.entities ent
WHERE ent.valid_until IS NULL
  AND (ent.entity_type IN ('Outcome', 'Asset', 'Project') OR ent.data ? 'stage' OR ent.data ? 'deal_name');

-- ─── 4. Operational Invoices View ────────────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_invoices AS
SELECT
    e.id AS evidence_id,
    e.tenant_id,
    e.canonical_id,
    COALESCE(e.metadata ->> 'invoice_number', e.source_reference, e.title) AS invoice_number,
    COALESCE((e.metadata ->> 'amount')::numeric, 0) AS amount,
    COALESCE((e.metadata ->> 'amount_cents')::integer, ((e.metadata ->> 'amount')::numeric * 100)::integer, 0) AS amount_cents,
    COALESCE(e.metadata ->> 'currency', 'USD') AS currency,
    COALESCE(e.metadata ->> 'status', 'paid') AS status,
    (e.metadata ->> 'due_at')::timestamptz AS due_at,
    COALESCE((e.metadata ->> 'paid_at')::timestamptz, e.captured_at) AS paid_at,
    COALESCE(e.metadata -> 'line_items', '[]'::jsonb) AS line_items,
    e.source_provider,
    e.source_reference,
    e.captured_at,
    e.created_at
FROM spine.evidence e
WHERE e.evidence_type IN ('invoice', 'receipt');

-- ─── 5. Operational Meetings View ────────────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_meetings AS
SELECT
    COALESCE(ev.id, act.id) AS id,
    COALESCE(ev.tenant_id, act.tenant_id) AS tenant_id,
    COALESCE(ev.canonical_id, act.related_canonical_id) AS canonical_id,
    COALESCE(ev.title, act.title) AS title,
    COALESCE(ev.excerpt, act.description, '') AS description,
    COALESCE((ev.metadata ->> 'start_time')::timestamptz, act.due_at) AS start_time,
    (ev.metadata ->> 'end_time')::timestamptz AS end_time,
    COALESCE((ev.metadata ->> 'duration_minutes')::integer, 30) AS duration_minutes,
    COALESCE(ev.metadata ->> 'meeting_url', '') AS meeting_url,
    COALESCE(ev.metadata ->> 'status', act.status, 'scheduled') AS status,
    COALESCE(ev.metadata ->> 'organizer', act.assigned_to, '') AS organizer,
    COALESCE(ev.metadata -> 'attendees', '[]'::jsonb) AS attendees,
    COALESCE(ev.source_provider, act.source_provider) AS source_provider,
    COALESCE(ev.captured_at, act.created_at) AS created_at
FROM spine.activities act
FULL OUTER JOIN spine.evidence ev
    ON act.tenant_id = ev.tenant_id
   AND act.source_reference = ev.source_reference
WHERE (act.activity_type = 'meeting' OR ev.evidence_type = 'calendar_event');

-- ─── 6. Operational Accounts View ────────────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_accounts AS
SELECT
    ent.id AS entity_uuid,
    ent.tenant_id,
    ent.canonical_id,
    COALESCE(ent.data ->> 'company_name', ent.name, '') AS company_name,
    COALESCE(ent.data ->> 'domain', '') AS domain,
    COALESCE(ent.industry, ent.data ->> 'industry', '') AS industry,
    COALESCE((ent.data ->> 'employee_count')::integer, 0) AS employee_count,
    COALESCE((ent.data ->> 'arr')::numeric, 0) AS arr,
    COALESCE((ent.data ->> 'mrr')::numeric, ((ent.data ->> 'arr')::numeric / 12), 0) AS mrr,
    COALESCE((ent.data ->> 'health_score')::numeric, 70) AS health_score,
    COALESCE(
        ent.data ->> 'health_band',
        CASE
            WHEN (ent.data ->> 'health_score')::numeric >= 80 THEN 'Green'
            WHEN (ent.data ->> 'health_score')::numeric >= 60 THEN 'Yellow'
            ELSE 'Red'
        END
    ) AS health_band,
    COALESCE(ent.data ->> 'risk_tier', 'LOW') AS risk_tier,
    ent.status,
    COALESCE(ent.provenance ->> 'source', ent.provenance ->> 'source_system', 'system') AS source_provider,
    ent.valid_from,
    ent.created_at,
    ent.updated_at
FROM spine.entities ent
WHERE ent.valid_until IS NULL
  AND ent.entity_type = 'Organization';

-- ─── 7. Operational Tasks View ───────────────────────────────────────────────
CREATE OR REPLACE VIEW spine.v_operational_tasks AS
SELECT
    act.id AS task_id,
    act.tenant_id,
    act.related_canonical_id,
    act.title,
    COALESCE(act.description, '') AS description,
    act.status,
    act.priority,
    act.due_at,
    act.completed_at,
    act.assigned_to,
    act.source_provider,
    act.source_reference,
    act.sync_state,
    COALESCE(act.metadata ->> 'category', 'general') AS category,
    COALESCE(act.metadata ->> 'impact', '') AS impact,
    act.created_at,
    act.updated_at
FROM spine.activities act
WHERE act.activity_type = 'task';
