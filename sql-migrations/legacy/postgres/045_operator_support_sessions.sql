-- 045_operator_support_sessions.sql
--
-- Durable store for scoped, expiring operator support access.
--
-- AUTHORED, NOT APPLIED. Applying this migration is a schema change to the
-- canonical database and requires separately authorized change control. Until
-- it is applied, apps/platform-console reports support access as
-- "not provisioned" and refuses to open a grant.
--
-- Model:
--   * Support access defaults to `metadata`. Reading customer business content
--     requires a row with scope = 'content', which only an operator holding the
--     `support:content` scope may create.
--   * Every grant is bound to exactly one tenant and one expiry. There is no
--     wildcard tenant and no non-expiring grant.
--   * Revocation is a timestamp, never a delete, so the audit trail survives.
--
-- Additive only: no existing relation is altered or dropped.

create table if not exists platform.operator_support_sessions (
  id                uuid primary key default gen_random_uuid(),
  operator_user_id  text        not null,
  operator_role     text        not null,
  tenant_id         text        not null,
  reason            text        not null,
  scope             text        not null default 'metadata',
  granted_by        text        not null,
  granted_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  revoked_at        timestamptz,
  revoked_by        text,
  trace_id          text,
  constraint operator_support_sessions_scope_check
    check (scope in ('metadata', 'content')),
  constraint operator_support_sessions_reason_check
    check (char_length(btrim(reason)) >= 8),
  constraint operator_support_sessions_expiry_check
    check (expires_at > granted_at),
  constraint operator_support_sessions_tenant_check
    check (char_length(btrim(tenant_id)) > 0)
);

comment on table platform.operator_support_sessions is
  'Scoped, expiring operator support access. Metadata by default; content requires an explicit content-scoped grant.';

comment on column platform.operator_support_sessions.scope is
  'metadata = structure and counts only; content = customer business content for the named tenant.';

-- Active-grant lookups are always by operator and always filtered on
-- revoked_at is null and expires_at > now().
create index if not exists operator_support_sessions_operator_active_idx
  on platform.operator_support_sessions (operator_user_id, expires_at desc)
  where revoked_at is null;

create index if not exists operator_support_sessions_tenant_idx
  on platform.operator_support_sessions (tenant_id, granted_at desc);

-- Row level security: the console connects with a role that must be granted
-- access explicitly. No policy is created here, so the table is closed by
-- default to every role except its owner.
alter table platform.operator_support_sessions enable row level security;
