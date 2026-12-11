-- ============================================================================
-- SpineWorkspace Canonical Spine — Core Schema
-- SQL + JSONB + AI Embeddings (pgvector)
--
-- Frozen laws enforced by design:
--   * The Spine is the canonical source of operational truth.
--   * No agent writes directly to the Spine (writes go through governed RPCs).
--   * Every meaningful mutation requires provenance, evidence, actor identity.
--   * Provider choices stay behind stable contracts (authorization_ref only —
--     no credentials are ever stored here).
-- ============================================================================

create extension if not exists vector;
create extension if not exists pg_trgm;

-- ----------------------------------------------------------------------------
-- Tenants + membership
-- ----------------------------------------------------------------------------
create table if not exists public.spine_tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  industry text,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member', -- owner | admin | member | viewer
  department text,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

-- Helper: tenants the current user belongs to
create or replace function public.member_tenant_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select tenant_id from public.workspace_members where user_id = auth.uid();
$$;

-- ----------------------------------------------------------------------------
-- Spine entities — SQL core + JSONB flex fields + vector embeddings
-- ----------------------------------------------------------------------------
create table if not exists public.spine_entities (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  entity_type text not null,          -- account | contact | deal | ticket | task | doc | ...
  domain text,                        -- revops | account-success | finance | ... (projection hint)
  name text not null,
  state text not null default 'active',
  external_ids jsonb not null default '{}'::jsonb,  -- { "salesforce": "001...", "hubspot": "123" }
  fields jsonb not null default '{}'::jsonb,        -- adaptive per-domain fields
  embedding vector(1536),
  -- provenance (frozen law: every mutation carries actor + evidence)
  source text not null default 'manual',            -- manual | connector:<id> | pipeline | import
  provenance jsonb not null default '{}'::jsonb,    -- { evidence: [...], pipeline_run: ... }
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists spine_entities_tenant_type_idx on public.spine_entities (tenant_id, entity_type);
create index if not exists spine_entities_domain_idx on public.spine_entities (tenant_id, domain);
create index if not exists spine_entities_fields_gin on public.spine_entities using gin (fields jsonb_path_ops);
create index if not exists spine_entities_name_trgm on public.spine_entities using gin (name gin_trgm_ops);
create index if not exists spine_entities_embedding_idx on public.spine_entities
  using ivfflat (embedding vector_cosine_ops) with (lists = 100);

create table if not exists public.spine_relationships (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  from_entity uuid not null references public.spine_entities(id) on delete cascade,
  to_entity uuid not null references public.spine_entities(id) on delete cascade,
  rel_type text not null,             -- owns | works_at | depends_on | related
  fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (tenant_id, from_entity, to_entity, rel_type)
);

create table if not exists public.spine_signals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  entity_id uuid references public.spine_entities(id) on delete cascade,
  signal_type text not null,          -- risk | renewal | anomaly | approval_needed | insight
  severity text not null default 'info',
  title text not null,
  payload jsonb not null default '{}'::jsonb,
  source text not null default 'pipeline',
  status text not null default 'open', -- open | acknowledged | resolved
  created_at timestamptz not null default now()
);

create index if not exists spine_signals_tenant_status_idx on public.spine_signals (tenant_id, status);

-- ----------------------------------------------------------------------------
-- Digital Memory — scoped memories with embeddings
-- ----------------------------------------------------------------------------
create table if not exists public.spine_memories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  scope text not null default 'org',  -- user | work | org
  user_id uuid references auth.users(id) on delete cascade,
  entity_id uuid references public.spine_entities(id) on delete set null,
  kind text not null default 'note',  -- note | decision | fact | doc_chunk | changelog | blog | page
  title text,
  content text not null,
  fields jsonb not null default '{}'::jsonb,
  embedding vector(1536),
  visibility text not null default 'private', -- private | tenant | public (tenant-zero CMS projection)
  source text not null default 'manual',
  provenance jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists spine_memories_tenant_scope_idx on public.spine_memories (tenant_id, scope);
create index if not exists spine_memories_visibility_idx on public.spine_memories (visibility) where visibility = 'public';
create index if not exists spine_memories_embedding_idx on public.spine_memories
  using ivfflat (embedding vector_cosine_ops) with (lists = 100);

-- ----------------------------------------------------------------------------
-- Connections — provider-agnostic (authorization_ref only, never credentials)
-- ----------------------------------------------------------------------------
create table if not exists public.spine_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  connector_id text not null,          -- spineworkspace.github, ...
  credential_provider text not null default 'descope', -- descope | supabase-oauth | manual
  authorization_ref text,              -- opaque ref; credentials live with the provider
  status text not null default 'pending', -- pending | connected | error | revoked
  health text not null default 'unknown', -- healthy | degraded | failed | unknown
  capabilities jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  last_validated_at timestamptz,
  connected_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, connector_id)
);

-- ----------------------------------------------------------------------------
-- Marketplace — connector registry, apps (plugins), installs
-- ----------------------------------------------------------------------------
create table if not exists public.spine_connector_registry (
  id text primary key,                 -- spineworkspace.github
  name text not null,
  category text not null,              -- operational | cognitive
  auth_type text not null default 'oauth',
  description text,
  icon text,
  departments jsonb not null default '[]'::jsonb,
  mcp_tools jsonb not null default '[]'::jsonb,
  manifest jsonb not null default '{}'::jsonb,
  published boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.spine_marketplace_apps (
  id text primary key,                 -- iw-spine-network | iw-continuity-bridge
  name text not null,
  kind text not null default 'plugin', -- plugin | connector-pack | agent
  version text not null default '1.0.0',
  description text,
  icon text,
  tools jsonb not null default '[]'::jsonb,      -- bundled connector/tool ids
  manifest jsonb not null default '{}'::jsonb,   -- full app manifest (triggers, capabilities)
  onboarding_trigger boolean not null default false,
  published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.spine_app_installs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.spine_tenants(id) on delete cascade,
  app_id text not null references public.spine_marketplace_apps(id) on delete cascade,
  status text not null default 'installed', -- installed | activating | active | disabled
  onboarding_completed boolean not null default false,
  installed_by uuid references auth.users(id),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, app_id)
);

-- ----------------------------------------------------------------------------
-- Provenance ledger — append-only audit of every meaningful mutation
-- ----------------------------------------------------------------------------
create table if not exists public.spine_events (
  id bigint generated always as identity primary key,
  tenant_id uuid references public.spine_tenants(id) on delete cascade,
  actor_id uuid references auth.users(id),
  actor_kind text not null default 'user', -- user | agent | pipeline | system
  action text not null,                    -- entity.created | connection.activated | app.installed | ...
  ref_table text,
  ref_id text,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists spine_events_tenant_idx on public.spine_events (tenant_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------
alter table public.spine_tenants enable row level security;
alter table public.profiles enable row level security;
alter table public.workspace_members enable row level security;
alter table public.spine_entities enable row level security;
alter table public.spine_relationships enable row level security;
alter table public.spine_signals enable row level security;
alter table public.spine_memories enable row level security;
alter table public.spine_connections enable row level security;
alter table public.spine_connector_registry enable row level security;
alter table public.spine_marketplace_apps enable row level security;
alter table public.spine_app_installs enable row level security;
alter table public.spine_events enable row level security;

-- profiles: own row
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- tenants: members can read
create policy "tenants_select_member" on public.spine_tenants for select
  using (id in (select public.member_tenant_ids()));

-- membership: user can read own memberships
create policy "members_select_own" on public.workspace_members for select
  using (user_id = auth.uid() or tenant_id in (select public.member_tenant_ids()));

-- tenant-scoped tables: members read/write within their tenants
create policy "entities_rw_member" on public.spine_entities for all
  using (tenant_id in (select public.member_tenant_ids()))
  with check (tenant_id in (select public.member_tenant_ids()));

create policy "relationships_rw_member" on public.spine_relationships for all
  using (tenant_id in (select public.member_tenant_ids()))
  with check (tenant_id in (select public.member_tenant_ids()));

create policy "signals_rw_member" on public.spine_signals for all
  using (tenant_id in (select public.member_tenant_ids()))
  with check (tenant_id in (select public.member_tenant_ids()));

-- memories: tenant scope + user scope + public CMS projection
create policy "memories_select" on public.spine_memories for select
  using (
    visibility = 'public'
    or (tenant_id in (select public.member_tenant_ids())
        and (scope <> 'user' or user_id = auth.uid()))
  );
create policy "memories_write_member" on public.spine_memories for insert
  with check (tenant_id in (select public.member_tenant_ids()));
create policy "memories_update_member" on public.spine_memories for update
  using (tenant_id in (select public.member_tenant_ids())
         and (scope <> 'user' or user_id = auth.uid()));
create policy "memories_delete_member" on public.spine_memories for delete
  using (tenant_id in (select public.member_tenant_ids())
         and (scope <> 'user' or user_id = auth.uid()));

create policy "connections_rw_member" on public.spine_connections for all
  using (tenant_id in (select public.member_tenant_ids()))
  with check (tenant_id in (select public.member_tenant_ids()));

-- registry + published apps: public read (marketplace is browsable pre-auth)
create policy "registry_select_all" on public.spine_connector_registry for select using (true);
create policy "apps_select_published" on public.spine_marketplace_apps for select using (published = true);

create policy "installs_rw_member" on public.spine_app_installs for all
  using (tenant_id in (select public.member_tenant_ids()))
  with check (tenant_id in (select public.member_tenant_ids()));

-- events: members read; insert-only (no update/delete policies = immutable)
create policy "events_select_member" on public.spine_events for select
  using (tenant_id in (select public.member_tenant_ids()));
create policy "events_insert_member" on public.spine_events for insert
  with check (tenant_id in (select public.member_tenant_ids()));

-- ----------------------------------------------------------------------------
-- Customer Zero JIT provisioning — @spineworkspace.ai auto-joins iw-customer-zero
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  tz uuid;
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;

  if new.email like '%@spineworkspace.ai' then
    select id into tz from public.spine_tenants where slug = 'iw-customer-zero';
    if tz is not null then
      insert into public.workspace_members (tenant_id, user_id, role)
      values (tz, new.id, 'admin')
      on conflict do nothing;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- Semantic search RPC (embeddings)
-- ----------------------------------------------------------------------------
create or replace function public.match_spine_memories(
  query_embedding vector(1536),
  match_tenant uuid,
  match_count int default 8
)
returns table (id uuid, title text, content text, kind text, similarity float)
language sql
stable
as $$
  select m.id, m.title, m.content, m.kind,
         1 - (m.embedding <=> query_embedding) as similarity
  from public.spine_memories m
  where m.tenant_id = match_tenant and m.embedding is not null
  order by m.embedding <=> query_embedding
  limit match_count;
$$;
