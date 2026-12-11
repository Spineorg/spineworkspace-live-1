-- Operator-managed links from a Lovable Cloud user to a Spine tenant.
-- Token claims never choose tenant, role, or host. host_adapter, when set,
-- must name a registered host (Claude, Cursor, ChatGPT, or any other adapter).
-- A host-class row must name that host. A human login may also record which
-- host completed it. This file is not applied to a live database here.
CREATE TABLE IF NOT EXISTS lovable_identity_bindings (
  issuer TEXT NOT NULL,
  lovable_user_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','admin','member','viewer','host')),
  host_adapter TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(issuer, lovable_user_id),
  CHECK(role <> 'host' OR host_adapter IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_lovable_identity_bindings_tenant ON lovable_identity_bindings(tenant_id, status);
