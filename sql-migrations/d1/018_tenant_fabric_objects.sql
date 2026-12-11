-- Migration: 018_tenant_fabric_objects.sql
-- Description: Continuity Resource Graph — runtime home for the full host
--   estate beyond MCP connections (docs/canonical/24-CONTINUITY-RESOURCE-GRAPH.md).
--
--   One row per (tenant_id, object_key): the same object reported by multiple
--   hosts is ONE node — each reporting host joins `bindings[]`; the object is
--   never repointed or duplicated. Distinct object_keys stay distinct pieces
--   (semantic dedup preserves difference, doesn't flatten it).
--
--   object_key shape: "<type>:<identity>" — e.g.
--     skill:aws-cdk            (one skill, bindings across claude/cursor/agents)
--     plugin:vercel            (one plugin, bindings per host)
--     context:perplexity-mcp   (one rule file, bindings + content hashes)
--     workflow:deploy-workers  (repo-scoped — shared across hosts)
--     memory_store:claude-code:auto-memory  (federated — host-scoped, indexed not merged)
--     chat_store:devin:summaries            (federated — counts only, never content)
--
--   Federation rule: memory/chat store keys embed the host — they index the
--   store's existence and shape (file counts), never its contents.

CREATE TABLE IF NOT EXISTS tenant_fabric_objects (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  object_type   TEXT NOT NULL,
  object_key    TEXT NOT NULL,
  name          TEXT,
  status        TEXT NOT NULL DEFAULT 'present',
  bindings      TEXT NOT NULL DEFAULT '[]',   -- JSON [{host, origin, seen_at}]
  metadata      TEXT NOT NULL DEFAULT '{}',   -- JSON — structural fields only, never credentials
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  UNIQUE(tenant_id, object_key)
);

CREATE INDEX IF NOT EXISTS idx_fabric_objects_type
  ON tenant_fabric_objects (tenant_id, object_type);
