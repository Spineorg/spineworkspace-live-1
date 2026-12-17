-- Customer Zero context-fetch provisioning (canonical D1 schema).
-- Aligns tenants.tenant_id with JWT / gateway x-tenant-id and seeds renewal-risk views.
-- Idempotent: safe to re-run on prod spineworkspace-spine-cache.

PRAGMA foreign_keys = ON;

-- Canonical Customer Zero tenant id must match JWT / gateway x-tenant-id.
UPDATE tenants
   SET tenant_id = 'iw-customer-zero',
       updated_at = datetime('now')
 WHERE tenant_slug = 'iw-customer-zero'
   AND tenant_id != 'iw-customer-zero';

-- Accounts view — renewal-risk account list / account anchor reads.
INSERT OR IGNORE INTO tenant_view_registry (
  tenant_id, view_id, view_version, package_id, department_key, view_name, ui_pattern,
  route_template, accepted_anchor_types_json, data_contract_json, projection_query_json,
  fetch_plan_json, field_projection_json, action_projection_json, memory_policy_json,
  evidence_policy_json, cache_policy_json, freshness_policy_json, status, created_at, updated_at
) VALUES (
  'iw-customer-zero',
  'accounts',
  1,
  'customer-zero-renewal-risk',
  'account-success',
  'Accounts',
  'table',
  '/workspace/work/account-success/accounts',
  '["account"]',
  '{"allowedRoles":["member","admin","owner","founder"]}',
  '{"rowPolicy":{"mode":"workspace_and_principal","workspaceField":"workspaceId","principalField":"ownerUserId","principalRestrictedRoles":["member"]}}',
  '{"relations":{"depth":2,"types":["contact","ticket"],"maximumNodes":25}}',
  '{"allowed":["entityId","canonicalType","displayLabel","lifecycleState","attributes.healthScore","attributes.renewalDate","attributes.ownerUserId"],"sections":["externalIdentities","provenance","evidence","knownRelationships","unresolvedLinks","uncertainties"],"sensitive":[]}',
  '{}',
  '{"scopes":["tenant","workspace"],"promotion":"governed"}',
  '{"requireSourceLinks":true}',
  '{}',
  '{"liveWithinMinutes":15,"recentWithinHours":24}',
  'active',
  datetime('now'),
  datetime('now')
);

-- Tickets view — support signal path for renewal-risk loop.
INSERT OR IGNORE INTO tenant_view_registry (
  tenant_id, view_id, view_version, package_id, department_key, view_name, ui_pattern,
  route_template, accepted_anchor_types_json, data_contract_json, projection_query_json,
  fetch_plan_json, field_projection_json, action_projection_json, memory_policy_json,
  evidence_policy_json, cache_policy_json, freshness_policy_json, status, created_at, updated_at
) VALUES (
  'iw-customer-zero',
  'tickets',
  1,
  'customer-zero-renewal-risk',
  'support',
  'Tickets',
  'table',
  '/workspace/work/support/tickets',
  '["ticket","account"]',
  '{"allowedRoles":["member","admin","owner","founder"]}',
  '{"rowPolicy":{"mode":"workspace_and_principal","workspaceField":"workspaceId","principalField":"ownerUserId","principalRestrictedRoles":["member"]}}',
  '{"relations":{"depth":1,"types":["account"],"maximumNodes":10}}',
  '{"allowed":["entityId","canonicalType","displayLabel","lifecycleState","attributes.status","attributes.priority","attributes.accountId"],"sections":["externalIdentities","provenance","evidence","knownRelationships","unresolvedLinks","uncertainties"],"sensitive":[]}',
  '{}',
  '{"scopes":["tenant","workspace"],"promotion":"governed"}',
  '{"requireSourceLinks":true}',
  '{}',
  '{"liveWithinMinutes":15,"recentWithinHours":24}',
  'active',
  datetime('now'),
  datetime('now')
);

