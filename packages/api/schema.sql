-- SpineWorkspace Unified Platform D1 Schema
-- Covers: Auth, Onboarding, RBAC, Entities, Metrics, Activities, Integrations, MCP, ADK, Capability Fabric

-- ─── Users & Authentication ───
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  name TEXT NOT NULL,
  avatar TEXT DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── RBAC ───
CREATE TABLE IF NOT EXISTS rbac_roles (
  role_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  capabilities TEXT, -- JSON array
  inherits TEXT, -- JSON array
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS rbac_users (
  user_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  level TEXT,
  scope TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS rbac_permissions (
  perm_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scope TEXT,
  gate_posture TEXT
);

-- ─── Onboarding ───
CREATE TABLE IF NOT EXISTS onboarding_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  status TEXT DEFAULT 'in_progress',
  current_step INTEGER DEFAULT 0,
  completed_steps TEXT, -- JSON array
  payload TEXT, -- JSON object
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tenant_spine_config (
  tenant_id TEXT PRIMARY KEY,
  industry TEXT,
  department TEXT,
  sub_role TEXT,
  user_type TEXT,
  company_size TEXT,
  enabled_entities TEXT, -- JSON array
  north_star_metric TEXT,
  schema_version TEXT DEFAULT 'v2.0',
  governance_posture TEXT, -- JSON object
  twin_greeting_id TEXT,
  onboarding_complete INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Entities (Core Spine) ───
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT DEFAULT 'active',
  priority TEXT DEFAULT 'medium',
  category TEXT,
  tags TEXT, -- JSON array
  metadata TEXT, -- JSON object
  owner TEXT,
  source TEXT,
  source_id TEXT,
  due_date TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Metrics ───
CREATE TABLE IF NOT EXISTS metrics (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT,
  category TEXT,
  period TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Activities / Audit Log ───
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  entity_id TEXT,
  action TEXT NOT NULL,
  details TEXT, -- JSON object
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Integrations ───
CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  config TEXT, -- JSON object
  status TEXT DEFAULT 'active',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── AI / Commands ───
CREATE TABLE IF NOT EXISTS ai_commands (
  id TEXT PRIMARY KEY,
  input TEXT NOT NULL,
  intent TEXT,
  entities_affected TEXT,
  response TEXT,
  success INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ai_sessions_core (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT,
  summary TEXT,
  intent TEXT,
  sentiment REAL DEFAULT 0,
  topics TEXT, -- JSON array
  metadata TEXT, -- JSON object
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Knowledge / Memory ───
CREATE TABLE IF NOT EXISTS knowledge_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_system TEXT,
  content_type TEXT,
  raw_content TEXT,
  metadata TEXT, -- JSON object
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Situations / Signals ───
CREATE TABLE IF NOT EXISTS situation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  confidence REAL DEFAULT 0,
  status TEXT DEFAULT 'active',
  details TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Accounts (MCP / Intelligence) ───
CREATE TABLE IF NOT EXISTS accounts_core (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT,
  status TEXT DEFAULT 'active',
  metadata TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS strategic_objectives (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  objective_name TEXT,
  status TEXT,
  target_date TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── ADK ───
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  capabilities TEXT, -- JSON array
  webhook_url TEXT,
  status TEXT DEFAULT 'active',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS adk_capabilities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  min_tier TEXT DEFAULT 'free',
  scopes TEXT,
  requires_connector INTEGER DEFAULT 0,
  routing_primary_type TEXT,
  routing_primary_target TEXT,
  routing_primary_strategy TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS adk_agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  endpoint TEXT,
  auth TEXT DEFAULT 'none',
  status TEXT DEFAULT 'active',
  last_seen TEXT,
  version TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS adk_cache_entries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  cache_value TEXT,
  expires_at TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Capability Fabric ───
CREATE TABLE IF NOT EXISTS capabilities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  scope TEXT,
  category TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS capability_tokens (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  hash TEXT NOT NULL,
  capabilities TEXT, -- JSON array
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS capability_executions (
  id TEXT PRIMARY KEY,
  capability_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  success INTEGER DEFAULT 0,
  execution_time INTEGER DEFAULT 0,
  result TEXT, -- JSON object
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Governance ───
CREATE TABLE IF NOT EXISTS governance_proposals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  confidence REAL DEFAULT 0,
  status TEXT DEFAULT 'pending',
  approved_by TEXT,
  approved_at TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- ─── Connectors ───
CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT DEFAULT 'disconnected',
  config TEXT, -- JSON object
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
