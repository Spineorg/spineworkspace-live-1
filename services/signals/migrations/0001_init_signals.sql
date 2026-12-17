-- Signals service schema
-- Event sourcing table for all platform signals

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  signal_type TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  source_service TEXT NOT NULL,
  source_id TEXT,
  
  -- Event data
  event_name TEXT NOT NULL,
  event_data TEXT NOT NULL, -- JSON
  
  -- Metadata
  user_id TEXT,
  request_id TEXT,
  correlation_id TEXT,
  
  -- Timestamps
  created_at INTEGER NOT NULL,
  processed_at INTEGER,
  
  -- Replay marker
  replayed_from_id TEXT, -- If this is a replay
  
  -- Indexing
  status TEXT DEFAULT 'pending', -- pending, processed, failed, replayed
  version INTEGER DEFAULT 1,
  
  created_at_unix INTEGER GENERATED ALWAYS AS (created_at) STORED,
  tenant_signal_idx TEXT GENERATED ALWAYS AS (tenant_id || ':' || signal_type) STORED
);

CREATE INDEX idx_signals_tenant_type ON signals(tenant_id, signal_type);
CREATE INDEX idx_signals_created ON signals(created_at DESC);
CREATE INDEX idx_signals_source ON signals(source_service, source_id);
CREATE INDEX idx_signals_correlation ON signals(correlation_id);
CREATE INDEX idx_signals_status ON signals(status);
CREATE INDEX idx_signals_request ON signals(request_id);

-- Signal subscriptions (who is listening)
CREATE TABLE IF NOT EXISTS signal_subscriptions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  service TEXT NOT NULL,
  signal_type TEXT NOT NULL,
  
  -- Listener config
  handler_url TEXT,
  filter_json TEXT, -- JSON filter criteria
  
  -- State
  active BOOLEAN DEFAULT TRUE,
  last_signal_id TEXT,
  last_processed_at INTEGER,
  
  -- Stats
  total_processed INTEGER DEFAULT 0,
  total_failed INTEGER DEFAULT 0,
  last_error TEXT,
  
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_subscriptions_tenant_service ON signal_subscriptions(tenant_id, service);
CREATE INDEX idx_subscriptions_signal_type ON signal_subscriptions(signal_type);
CREATE INDEX idx_subscriptions_active ON signal_subscriptions(active);

-- Replay batches (for replaying historical signals)
CREATE TABLE IF NOT EXISTS replay_batches (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  
  -- Query params
  signal_type TEXT,
  start_time INTEGER,
  end_time INTEGER,
  filter_json TEXT,
  
  -- Status
  status TEXT, -- pending, in-progress, completed, failed
  progress_count INTEGER DEFAULT 0,
  total_count INTEGER,
  
  -- Executor
  started_by TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  
  -- Results
  replayed_signal_ids TEXT, -- JSON array
  error_message TEXT
);

CREATE INDEX idx_replays_tenant ON replay_batches(tenant_id);
CREATE INDEX idx_replays_status ON replay_batches(status);
CREATE INDEX idx_replays_created ON replay_batches(started_at DESC);

-- Signal patterns (for anomaly detection + rule matching)
CREATE TABLE IF NOT EXISTS signal_patterns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  
  pattern_name TEXT NOT NULL,
  signal_type TEXT NOT NULL,
  match_criteria TEXT NOT NULL, -- JSON
  
  -- Actions when matched
  action_type TEXT, -- alert, auto-remediate, escalate
  action_config TEXT, -- JSON
  
  active BOOLEAN DEFAULT TRUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_patterns_tenant_type ON signal_patterns(tenant_id, signal_type);
CREATE INDEX idx_patterns_active ON signal_patterns(active);
