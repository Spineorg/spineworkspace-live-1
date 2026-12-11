-- =============================================================================
-- Migration: 086_spine_operational_business_expected_fields.sql
-- Description: Register expected & required operational business fields for
--              Communication, Messaging, Meetings, CRM, Finance, and Documents.
-- Aligns with: 037_spine_seed_expected_fields.sql, 080_canonical_spine_entities.sql,
--              081_neon_workbench_spine_v1.sql, 085_spine_mapping_plane.sql,
--              and @spineworkspace/spine-schema.
-- =============================================================================

-- Ensure table exists if not created in 035
CREATE TABLE IF NOT EXISTS spine_expected_fields (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(50) NOT NULL,
    layer_level INTEGER NOT NULL CHECK (layer_level IN (1, 2, 3)),
    required_fields JSONB NOT NULL DEFAULT '[]',
    expected_fields JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (entity_type, layer_level)
);

-- =============================================================================
-- 1. Communication: Email (Layer 3 - Operational Interaction)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('email', 3,
  '["id", "sender_email", "created_at"]'::jsonb,
  '["id", "sender_name", "sender_email", "recipient_emails", "cc_emails", "subject", "preview", "body", "attachments", "folder", "is_read", "is_starred", "has_attachments", "thread_id", "received_at", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- =============================================================================
-- 2. Communication: Chat & Team Messaging (Layer 3 - Operational Interaction)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('chat_message', 3,
  '["id", "channel_id", "content", "created_at"]'::jsonb,
  '["id", "channel_id", "channel_name", "user_id", "user_name", "user_email", "content", "thread_id", "reactions", "attachments", "sent_at", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- Chat Channels (Layer 2 - Contextual Channel)
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('chat_channel', 2,
  '["id", "name", "created_at"]'::jsonb,
  '["id", "name", "topic", "purpose", "is_private", "member_count", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- Chat Users (Layer 1 - Identity)
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('chat_user', 1,
  '["id", "display_name", "created_at"]'::jsonb,
  '["id", "display_name", "email", "avatar_url", "timezone", "is_bot", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- =============================================================================
-- 3. Activity & Scheduling: Meetings and Calendar Events (Layer 3)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('meeting', 3,
  '["id", "title", "start_time", "created_at"]'::jsonb,
  '["id", "title", "description", "start_time", "end_time", "duration_minutes", "meeting_url", "status", "organizer", "attendees", "location", "recording_url", "transcript_url", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('calendar_event', 3,
  '["id", "title", "start_time", "created_at"]'::jsonb,
  '["id", "title", "description", "start_time", "end_time", "duration_minutes", "meeting_url", "status", "organizer", "attendees", "location", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- =============================================================================
-- 4. CRM & Pipeline: Deals & Leads (Layer 2 - Contextual Business Entity)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('deal', 2,
  '["id", "name", "amount", "stage", "created_at"]'::jsonb,
  '["id", "name", "deal_name", "account_id", "company_name", "amount", "currency", "stage", "probability", "expected_close_date", "assigned_to", "owner_id", "source", "status", "pipeline", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('lead', 2,
  '["id", "email", "created_at"]'::jsonb,
  '["id", "email", "first_name", "last_name", "company", "title", "phone", "status", "lead_source", "score", "owner_id", "converted_account_id", "converted_contact_id", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- =============================================================================
-- 5. Finance & Invoicing: Invoices & Transactions (Layer 2)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('revenue_transaction', 2,
  '["id", "amount", "currency", "created_at"]'::jsonb,
  '["id", "account_id", "transaction_type", "amount", "currency", "status", "invoice_id", "payment_method", "processed_at", "reference_id", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- Update invoice in layer 2 with full billing fields
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('invoice', 2,
  '["id", "invoice_number", "amount", "created_at"]'::jsonb,
  '["id", "account_id", "invoice_number", "amount", "amount_cents", "currency", "status", "due_date", "due_at", "paid_date", "paid_at", "payment_method", "line_items", "customer_email", "billing_address", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- =============================================================================
-- 6. Accounts Intelligence: TAM & Customer Health (Layer 2)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('tam_account', 2,
  '["id", "company_name", "created_at"]'::jsonb,
  '["id", "company_name", "domain", "industry", "health_score", "health_band", "risk_tier", "arr", "mrr", "csm_owner", "ae_owner", "renewal_date", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;

-- =============================================================================
-- 7. Knowledge & Content: Documents (Layer 2)
-- =============================================================================
INSERT INTO spine_expected_fields (entity_type, layer_level, required_fields, expected_fields) VALUES
('document', 2,
  '["id", "title", "created_at"]'::jsonb,
  '["id", "title", "content", "category", "description", "mime_type", "storage_url", "author_id", "view_count", "is_starred", "created_at", "updated_at"]'::jsonb
) ON CONFLICT (entity_type, layer_level) DO UPDATE SET
  required_fields = EXCLUDED.required_fields,
  expected_fields = EXCLUDED.expected_fields;
