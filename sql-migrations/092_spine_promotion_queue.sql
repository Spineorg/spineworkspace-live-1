-- =============================================================================
-- 092_spine_promotion_queue.sql
--
-- Promotion Queue: the controlled bridge from observed context to durable
-- organizational assets.
--
-- Implements the Frozen Canonical Spine Architecture:
-- "observed input → triage → promotion candidate → Promotion Queue
--  → evidence / freshness / contradiction / authority checks
--  → policy decision → promote / reject / defer / supersede / revoke
--  → versioned Spine asset or memory"
-- =============================================================================

SET search_path TO spine, public;

CREATE TABLE IF NOT EXISTS spine.promotion_queue (
  -- Identity
  id                  TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  promotion_id        TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,

  -- Classification
  scope               TEXT NOT NULL,           -- organizational, human, ai
  candidate_type      TEXT NOT NULL,           -- fact, evidence, insight, proposal, etc.
  asset_class         TEXT NOT NULL,           -- FACT, EVIDENCE, INSIGHT, etc.

  -- References
  source_ref          TEXT NOT NULL,           -- run ID, event ID, artifact ID
  entity_refs         JSONB DEFAULT '[]',      -- entity anchors
  work_refs           JSONB DEFAULT '[]',      -- work anchors

  -- Content
  candidate_ref       TEXT NOT NULL,           -- the actual candidate content
  evidence_refs       JSONB DEFAULT '[]',      -- supporting evidence

  -- Evaluation
  confidence          DOUBLE PRECISION NOT NULL DEFAULT 0.5,
  freshness           TEXT DEFAULT 'unknown',  -- current, recent, stale, unknown
  contradiction_state TEXT DEFAULT 'unchecked', -- unchecked, no_contradiction, contradicted

  -- Classification and authority
  classification      TEXT DEFAULT 'internal', -- public, internal, confidential, restricted, pii
  authority_required  TEXT,                    -- who must approve

  -- State machine
  state               TEXT NOT NULL DEFAULT 'candidate',

  -- Review
  reviewed_by         TEXT,
  review_reason       TEXT,
  reviewed_at         TIMESTAMPTZ,

  -- Supersession
  superseded_by       TEXT,
  supersedes          TEXT,

  -- Temporal
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  promoted_at         TIMESTAMPTZ,

  -- Trace
  trace_id            TEXT,
  correlation_id      TEXT,
  metadata            JSONB DEFAULT '{}'
);

-- Indexes
CREATE INDEX IF NOT EXISTS promotion_queue_tenant_idx ON spine.promotion_queue (tenant_id);
CREATE INDEX IF NOT EXISTS promotion_queue_state_idx ON spine.promotion_queue (tenant_id, state);
CREATE INDEX IF NOT EXISTS promotion_queue_type_idx ON spine.promotion_queue (tenant_id, candidate_type);
CREATE INDEX IF NOT EXISTS promotion_queue_entity_idx ON spine.promotion_queue USING gin (entity_refs);
CREATE INDEX IF NOT EXISTS promotion_queue_work_idx ON spine.promotion_queue USING gin (work_refs);

COMMENT ON TABLE spine.promotion_queue IS
  'The Promotion Queue — controlled bridge from observed context to durable '
  'organizational assets. Governs how context becomes a versioned Spine asset.';
