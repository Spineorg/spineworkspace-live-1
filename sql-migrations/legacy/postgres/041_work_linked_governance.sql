-- Governance Hardening — Work-Linked Proposals + Durable Approval State
-- Home: Neon fortress DB (Core Spine truth)
-- D1: checkpoint runtime state separately via 042

-- ─── spine_proposals ───────────────────────────────────────────────────────────
-- Proposals are work-native objects. Every proposal MUST attach to a work item.
-- OODA lifecycle: observed → oriented → decision_pending → approved_to_act → executing → verified → closed

CREATE TABLE IF NOT EXISTS spine_proposals (
  proposal_id           TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  account_id            TEXT NOT NULL,

  -- OODA lifecycle
  ooda_stage            TEXT NOT NULL DEFAULT 'observed',
  state                 TEXT NOT NULL DEFAULT 'draft',
  priority              TEXT NOT NULL DEFAULT 'medium',

  -- Work linkage (MANDATORY — proposal = work-native)
  work_item_id          TEXT NOT NULL REFERENCES spine_work_items(id),
  source_surface        TEXT NOT NULL,
  source_view_id        TEXT,
  projection_ref        TEXT,
  proposal_origin       TEXT NOT NULL,

  -- Target
  target_entity_type    TEXT,
  target_entity_id      TEXT,
  target_field          TEXT,
  proposed_value        JSONB,
  execution_ref         TEXT,

  -- Evidence & rationale
  rationale             TEXT NOT NULL,
  evidence_refs         TEXT[] NOT NULL DEFAULT '{}',
  context_manifest      JSONB NOT NULL DEFAULT '{}',

  -- Governance linkage
  approval_policy_ref   TEXT,
  decision_due_at       TIMESTAMPTZ,

  -- Lifecycle
  proposed_by           TEXT NOT NULL,
  proposed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at            TIMESTAMPTZ,
  executed_at           TIMESTAMPTZ,
  executed_by           TEXT,
  superseded_by         TEXT REFERENCES spine_proposals(proposal_id),

  -- Versioning
  version               INTEGER NOT NULL DEFAULT 1,

  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_proposals_work ON spine_proposals(work_item_id, ooda_stage, state);
CREATE INDEX IF NOT EXISTS idx_proposals_tenant ON spine_proposals(tenant_id, ooda_stage, proposed_at);
CREATE INDEX IF NOT EXISTS idx_proposals_origin ON spine_proposals(proposal_origin, ooda_stage);
CREATE INDEX IF NOT EXISTS idx_proposals_target ON spine_proposals(target_entity_type, target_entity_id);


-- ─── spine_approvals hardening ────────────────────────────────────────────────
-- Approvals are decision envelopes around proposals, not standalone tasks.

ALTER TABLE spine_approvals
  ADD COLUMN IF NOT EXISTS proposal_id TEXT REFERENCES spine_proposals(proposal_id);

ALTER TABLE spine_approvals
  ADD COLUMN IF NOT EXISTS approval_type TEXT NOT NULL DEFAULT 'human';

ALTER TABLE spine_approvals
  ADD COLUMN IF NOT EXISTS context_manifest JSONB NOT NULL DEFAULT '{}';

ALTER TABLE spine_approvals
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE spine_approvals
  ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_approvals_proposal ON spine_approvals(proposal_id);

-- Partial index speeds up pending-approval queue scans
CREATE INDEX IF NOT EXISTS idx_approvals_pending
  ON spine_approvals(tenant_id, status, created_at)
  WHERE status = 'pending';


-- ─── spine_audit_log append-only guard ────────────────────────────────────────
-- Audit events are immutable once written.
-- Guard is conditional because some envs may not have spine_audit_log yet.
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'spine_audit_log') THEN
    CREATE OR REPLACE FUNCTION prevent_audit_mutation()
    RETURNS TRIGGER AS
    $$
    BEGIN
      RAISE EXCEPTION 'spine_audit_log is append-only';
    END;
    $$
    LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS audit_log_immutable ON spine_audit_log;
    CREATE TRIGGER audit_log_immutable
      BEFORE UPDATE OR DELETE ON spine_audit_log
      FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();
  END IF;
END
$do$;
