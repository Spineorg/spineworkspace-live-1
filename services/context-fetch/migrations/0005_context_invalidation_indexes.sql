-- CTX-01: indexed, tenant/workspace/cause-scoped invalidation lookups.
-- Derived snapshot tables only. Source / Work rows are never this cache.

CREATE INDEX IF NOT EXISTS idx_context_snapshots_invalidate_workspace
  ON view_context_snapshots (tenant_id, workspace_id, selected_spine_id);

CREATE INDEX IF NOT EXISTS idx_context_snapshots_invalidate_principal
  ON view_context_snapshots (tenant_id, principal_id);

CREATE INDEX IF NOT EXISTS idx_entity360_invalidate_anchor
  ON entity360_projection_snapshots (tenant_id, anchor_spine_id);
