-- AI Entity Projection Table
-- Stores AI-generated insights cross-linked to canonical entities.
-- These fields are NEVER in the canonical spine. They are projected at render time.

CREATE TABLE IF NOT EXISTS ai_entity_projection (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,

  -- Health & Risk
  health_score REAL,
  health_trend TEXT CHECK (health_trend IN ('improving', 'stable', 'declining')),
  health_drivers TEXT, -- JSON: [{factor, impact, direction}]
  risk_score REAL,
  risk_factors TEXT, -- JSON: [{factor, severity, evidence}]
  risk_escalation TEXT CHECK (risk_escalation IN ('none', 'watch', 'alert', 'critical')),

  -- Prediction
  predicted_outcome TEXT,
  predicted_probability REAL,
  predicted_value REAL,
  predicted_date TEXT,
  prediction_model TEXT,
  prediction_confidence REAL,

  -- Recommendation
  next_best_action TEXT,
  action_priority TEXT CHECK (action_priority IN ('urgent', 'high', 'medium', 'low')),
  action_deadline TEXT,
  action_rationale TEXT,

  -- Context Assembly
  ai_summary TEXT,
  ai_briefing TEXT,
  relevant_history TEXT, -- JSON: [{event, date, relevance}]
  similar_entities TEXT, -- JSON: [{entity_type, entity_id, similarity, reason}]
  cross_domain_impact TEXT, -- JSON: [{domain, impact, severity}]

  -- Scoring
  engagement_score REAL,
  momentum_score REAL,
  value_score REAL,
  composite_score REAL,

  -- Audit
  projected_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT,
  model_version TEXT,

  UNIQUE(tenant_id, entity_type, entity_id)
);

-- Index for fast lookups by tenant + entity type
CREATE INDEX IF NOT EXISTS idx_ai_projection_tenant_type
  ON ai_entity_projection(tenant_id, entity_type);

-- Index for fast lookups by tenant + entity ID
CREATE INDEX IF NOT EXISTS idx_ai_projection_tenant_entity
  ON ai_entity_projection(tenant_id, entity_type, entity_id);

-- Index for cleanup of expired projections
CREATE INDEX IF NOT EXISTS idx_ai_projection_expires
  ON ai_entity_projection(expires_at);
