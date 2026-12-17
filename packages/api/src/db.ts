import { Entity, Metric, Activity, EntityType, EntityStatus, Priority, OnboardingSession, TenantSpineConfig, RBACUser, RBACRole } from "./types";
import { writeEntityViaPipeline } from "./spine-fabric-integration";

function generateId(): string {
  return crypto.randomUUID();
}

// Entity CRUD operations
// MANDATORY: All entity writes go through Spine Fabric (via Pipeline)
export async function createEntity(
  db: D1Database,
  tenantId: string,
  data: Omit<Entity, "id" | "created_at" | "updated_at">,
  pipeline?: Fetcher
): Promise<Entity> {
  // MANDATORY: Route through Pipeline for canonical Spine write
  if (pipeline) {
    const spineEntity = await writeEntityViaPipeline(pipeline, {
      tenant_id: tenantId,
      entity_type: data.type,
      title: data.title,
      description: data.description || undefined,
      status: data.status || "active",
      priority: data.priority || "medium",
      category: data.category || undefined,
      tags: data.tags || undefined,
      owner: data.owner || undefined,
      due_date: data.due_date || undefined,
      source: data.source || "manual",
      source_id: data.source_id || undefined,
      parent_id: data.parent_id || undefined,
      metadata: data.metadata || undefined,
    });
    
    // Return API entity format
    return {
      id: spineEntity.canonical_id,
      tenant_id: tenantId,
      type: data.type,
      title: data.title,
      description: data.description,
      status: data.status || "active",
      priority: data.priority || "medium",
      category: data.category,
      tags: data.tags,
      metadata: data.metadata,
      parent_id: data.parent_id,
      owner: data.owner,
      source: data.source || "manual",
      source_id: data.source_id,
      due_date: data.due_date,
      created_at: spineEntity.metadata.created_at,
      updated_at: spineEntity.metadata.updated_at,
    } as Entity;
  }
  
  // Fallback: Direct D1 write (deprecated, will be removed)
  console.warn("[API] Direct D1 write deprecated, use Pipeline for Spine Fabric writes");
  const id = generateId();
  const now = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, description, status, priority, category, tags, metadata, parent_id, owner, source, source_id, due_date, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
    )
    .bind(
      id,
      tenantId,
      data.type,  // entity_type
      id,        // entity_key
      data.type, // type
      data.title,
      data.description || null,
      data.status || "active",
      data.priority || "medium",
      data.category || null,
      data.tags ? JSON.stringify(data.tags) : null,
      data.metadata ? JSON.stringify(data.metadata) : null,
      data.parent_id || null,
      data.owner || null,
      data.source || "manual",
      data.source_id || null,
      data.due_date || null,
      now,
      now
    )
    .run();

  return { ...data, id, created_at: now, updated_at: now } as Entity;
}

export async function getEntity(db: D1Database, id: string): Promise<Entity | null> {
  const result = await db.prepare("SELECT * FROM entities WHERE id = ?").bind(id).first();
  if (!result) return null;
  return parseEntity(result);
}

export async function updateEntity(
  db: D1Database,
  id: string,
  data: Partial<Entity>
): Promise<Entity | null> {
  const now = new Date().toISOString();
  const existing = await getEntity(db, id);
  if (!existing) return null;

  const updates: string[] = [];
  const values: unknown[] = [];

  if (data.title !== undefined) {
    updates.push("title = ?");
    values.push(data.title);
  }
  if (data.description !== undefined) {
    updates.push("description = ?");
    values.push(data.description);
  }
  if (data.status !== undefined) {
    updates.push("status = ?");
    values.push(data.status);
  }
  if (data.priority !== undefined) {
    updates.push("priority = ?");
    values.push(data.priority);
  }
  if (data.category !== undefined) {
    updates.push("category = ?");
    values.push(data.category);
  }
  if (data.tags !== undefined) {
    updates.push("tags = ?");
    values.push(JSON.stringify(data.tags));
  }
  if (data.metadata !== undefined) {
    updates.push("metadata = ?");
    values.push(JSON.stringify(data.metadata));
  }
  if (data.owner !== undefined) {
    updates.push("owner = ?");
    values.push(data.owner);
  }
  if (data.due_date !== undefined) {
    updates.push("due_date = ?");
    values.push(data.due_date);
  }

  updates.push("updated_at = ?");
  values.push(now);
  values.push(id);

  await db
    .prepare(`UPDATE entities SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...values)
    .run();

  return getEntity(db, id);
}

export async function deleteEntity(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM entities WHERE id = ?").bind(id).run();
  return result.meta.changes > 0;
}

export async function listEntities(
  db: D1Database,
  tenantId: string,
  filters: {
    type?: EntityType;
    status?: EntityStatus;
    category?: string;
    owner?: string;
    source?: string;
    limit?: number;
    offset?: number;
  } = {}
): Promise<Entity[]> {
  let query = "SELECT * FROM entities WHERE tenant_id = ?";
  const values: unknown[] = [tenantId];

  if (filters.type) {
    query += " AND type = ?";
    values.push(filters.type);
  }
  if (filters.status) {
    query += " AND status = ?";
    values.push(filters.status);
  }
  if (filters.category) {
    query += " AND category = ?";
    values.push(filters.category);
  }
  if (filters.owner) {
    query += " AND owner = ?";
    values.push(filters.owner);
  }
  if (filters.source) {
    query += " AND source = ?";
    values.push(filters.source);
  }

  query += " ORDER BY updated_at DESC";
  const limit = Number(filters.limit) || 100;
  const offset = Number(filters.offset) || 0;
  if (!Number.isFinite(limit) || !Number.isFinite(offset)) {
    throw new Error("Invalid limit or offset value");
  }
  const safeLimit = Math.max(1, Math.min(limit, 1000));
  const safeOffset = Math.max(0, offset);
  query += ` LIMIT ${safeLimit} OFFSET ${safeOffset}`;

  const result = await db
    .prepare(query)
    .bind(...values)
    .all();
  return (result.results || []).map(parseEntity);
}

export async function searchEntities(db: D1Database, query: string): Promise<Entity[]> {
  const result = await db
    .prepare(
      `
    SELECT e.* FROM entities e
    JOIN entities_fts fts ON e.id = fts.id
    WHERE entities_fts MATCH ?
    ORDER BY rank
    LIMIT 50
  `
    )
    .bind(query)
    .all();
  return (result.results || []).map(parseEntity);
}

// Metrics operations
export async function createMetric(
  db: D1Database,
  data: Omit<Metric, "id" | "created_at">
): Promise<Metric> {
  const id = generateId();
  const now = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO metrics (id, key, value, unit, category, period, period_start, period_end, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
    )
    .bind(
      id,
      data.key,
      data.value,
      data.unit || null,
      data.category,
      data.period || null,
      data.period_start || null,
      data.period_end || null,
      now
    )
    .run();

  return { ...data, id, created_at: now };
}

export async function getMetrics(
  db: D1Database,
  category?: string,
  period?: string
): Promise<Metric[]> {
  let query = "SELECT * FROM metrics WHERE 1=1";
  const values: unknown[] = [];

  if (category) {
    query += " AND category = ?";
    values.push(category);
  }
  if (period) {
    query += " AND period = ?";
    values.push(period);
  }

  query += " ORDER BY created_at DESC LIMIT 100";

  const result = await db
    .prepare(query)
    .bind(...values)
    .all();
  return (result.results || []).map((r) => ({
    id: r.id as string,
    key: r.key as string,
    value: r.value as number,
    unit: r.unit as string | undefined,
    category: r.category as string,
    period: r.period as string | undefined,
    period_start: r.period_start as string | undefined,
    period_end: r.period_end as string | undefined,
    created_at: r.created_at as string,
  }));
}

export async function getLatestMetrics(
  db: D1Database,
  category?: string
): Promise<Record<string, number>> {
  let query = `
    SELECT key, value FROM metrics m1
    WHERE created_at = (
      SELECT MAX(created_at) FROM metrics m2 WHERE m2.key = m1.key
    )
  `;
  const values: unknown[] = [];

  if (category) {
    query += " AND category = ?";
    values.push(category);
  }

  const result = await db
    .prepare(query)
    .bind(...values)
    .all();
  const metrics: Record<string, number> = {};
  for (const r of result.results || []) {
    metrics[r.key as string] = r.value as number;
  }
  return metrics;
}

// Activity logging
export async function logActivity(
  db: D1Database,
  data: Omit<Activity, "id" | "created_at">
): Promise<Activity> {
  const id = generateId();
  const now = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO activities (id, entity_id, action, actor, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `
    )
    .bind(
      id,
      data.entity_id || null,
      data.action,
      data.actor || null,
      data.details ? JSON.stringify(data.details) : null,
      now
    )
    .run();

  return { ...data, id, created_at: now };
}

export async function getActivities(
  db: D1Database,
  entityId?: string,
  limit = 50
): Promise<Activity[]> {
  let query = "SELECT * FROM activities";
  const values: unknown[] = [];

  if (entityId) {
    query += " WHERE entity_id = ?";
    values.push(entityId);
  }

  query += " ORDER BY created_at DESC LIMIT ?";
  values.push(limit);

  const result = await db
    .prepare(query)
    .bind(...values)
    .all();
  return (result.results || []).map((r) => ({
    id: r.id as string,
    entity_id: r.entity_id as string | undefined,
    action: r.action as string,
    actor: r.actor as string | undefined,
    details: r.details ? JSON.parse(r.details as string) : undefined,
    created_at: r.created_at as string,
  }));
}

// Dashboard aggregations
export async function getDashboardStats(db: D1Database, tenantId: string): Promise<{
  totalEntities: number;
  byType: Record<string, number>;
  byStatus: Record<string, number>;
  recentActivity: Activity[];
}> {
  const [total, byType, byStatus, activity] = await Promise.all([
    db.prepare("SELECT COUNT(*) as count FROM entities WHERE tenant_id = ?").bind(tenantId).first(),
    db.prepare("SELECT type, COUNT(*) as count FROM entities WHERE tenant_id = ? GROUP BY type").bind(tenantId).all(),
    db.prepare("SELECT status, COUNT(*) as count FROM entities WHERE tenant_id = ? GROUP BY status").bind(tenantId).all(),
    getActivities(db, undefined, 10),
  ]);

  return {
    totalEntities: (total?.count as number) || 0,
    byType: Object.fromEntries((byType.results || []).map((r) => [r.type, r.count])),
    byStatus: Object.fromEntries((byStatus.results || []).map((r) => [r.status, r.count])),
    recentActivity: activity,
  };
}

// Helper to parse entity from DB row
function parseEntity(row: Record<string, unknown>): Entity {
  return {
    id: row.id as string,
    type: row.type as EntityType,
    title: row.title as string,
    description: row.description as string | undefined,
    status: row.status as EntityStatus,
    priority: row.priority as Priority,
    category: row.category as string | undefined,
    tags: row.tags ? JSON.parse(row.tags as string) : undefined,
    metadata: row.metadata ? JSON.parse(row.metadata as string) : undefined,
    parent_id: row.parent_id as string | undefined,
    owner: row.owner as string | undefined,
    source: row.source as string | undefined,
    source_id: row.source_id as string | undefined,
    due_date: row.due_date as string | undefined,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

// ============ Onboarding ============
export async function createOnboardingSession(
  db: D1Database,
  data: {
    id?: string;
    user_id: string;
    tenant_id: string;
    status?: string;
    current_step?: number;
    completed_steps?: number[];
    payload?: Record<string, unknown>;
  }
): Promise<OnboardingSession> {
  const id = data.id || generateId();
  const now = new Date().toISOString();
  const current_step = data.current_step ?? 0;
  const completed_steps = data.completed_steps ?? [];
  const payload = data.payload ?? {};
  const status = data.status || "in_progress";

  await db
    .prepare(
      `
    INSERT INTO onboarding_sessions (id, user_id, tenant_id, status, current_step, completed_steps, payload, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
    )
    .bind(
      id,
      data.user_id,
      data.tenant_id,
      status,
      current_step,
      JSON.stringify(completed_steps),
      JSON.stringify(payload),
      now,
      now
    )
    .run();

  return {
    id,
    user_id: data.user_id,
    tenant_id: data.tenant_id,
    status: status as "in_progress" | "completed" | "abandoned",
    current_step,
    completed_steps,
    payload,
    created_at: now,
    updated_at: now,
  };
}

export async function getOnboardingSession(
  db: D1Database,
  token: string
): Promise<OnboardingSession | null> {
  const result = await db
    .prepare("SELECT * FROM onboarding_sessions WHERE id = ?")
    .bind(token)
    .first();
  if (!result) return null;
  return parseOnboardingSession(result);
}

export async function updateOnboardingSession(
  db: D1Database,
  token: string,
  step: number,
  payload: Record<string, unknown>
): Promise<OnboardingSession | null> {
  const now = new Date().toISOString();
  const session = await getOnboardingSession(db, token);
  if (!session) return null;

  const completed_steps = [...new Set([...session.completed_steps, step])].sort((a, b) => a - b);
  const mergedPayload = { ...session.payload, ...payload };
  const nextStep = Math.min(step + 1, 6);

  await db
    .prepare(
      `
    UPDATE onboarding_sessions
    SET current_step = ?, completed_steps = ?, payload = ?, updated_at = ?
    WHERE id = ?
  `
    )
    .bind(nextStep, JSON.stringify(completed_steps), JSON.stringify(mergedPayload), now, token)
    .run();

  return getOnboardingSession(db, token);
}

function parseOnboardingSession(row: Record<string, unknown>): OnboardingSession {
  return {
    id: row.id as string,
    user_id: row.user_id as string,
    tenant_id: row.tenant_id as string,
    status: row.status as "in_progress" | "completed" | "abandoned",
    current_step: row.current_step as number,
    completed_steps: row.completed_steps ? JSON.parse(row.completed_steps as string) : [],
    payload: row.payload ? JSON.parse(row.payload as string) : {},
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

// ============ Tenant Spine Config ============
export async function createTenantSpineConfig(
  db: D1Database,
  data: Omit<TenantSpineConfig, "created_at" | "updated_at">
): Promise<TenantSpineConfig> {
  const now = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO tenant_spine_config (
      tenant_id, industry, department, sub_role, user_type, company_size,
      enabled_entities, north_star_metric, schema_version, governance_posture,
      twin_greeting_id, onboarding_complete, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `
    )
    .bind(
      data.tenant_id,
      data.industry || null,
      data.department || null,
      data.sub_role || null,
      data.user_type || null,
      data.company_size || null,
      data.enabled_entities ? JSON.stringify(data.enabled_entities) : null,
      data.north_star_metric || null,
      data.schema_version || "v2.0",
      data.governance_posture ? JSON.stringify(data.governance_posture) : null,
      data.twin_greeting_id || null,
      data.onboarding_complete ?? 0,
      now,
      now
    )
    .run();

  return { ...data, created_at: now, updated_at: now };
}

export async function getTenantSpineConfig(
  db: D1Database,
  tenantId: string
): Promise<TenantSpineConfig | null> {
  const result = await db
    .prepare("SELECT * FROM tenant_spine_config WHERE tenant_id = ?")
    .bind(tenantId)
    .first();
  if (!result) return null;
  return parseTenantSpineConfig(result);
}

export async function updateTenantSpineConfig(
  db: D1Database,
  tenantId: string,
  data: Partial<TenantSpineConfig>
): Promise<TenantSpineConfig | null> {
  const now = new Date().toISOString();
  const existing = await getTenantSpineConfig(db, tenantId);
  if (!existing) return null;

  const updates: string[] = [];
  const values: unknown[] = [];

  if (data.industry !== undefined) {
    updates.push("industry = ?");
    values.push(data.industry);
  }
  if (data.department !== undefined) {
    updates.push("department = ?");
    values.push(data.department);
  }
  if (data.sub_role !== undefined) {
    updates.push("sub_role = ?");
    values.push(data.sub_role);
  }
  if (data.user_type !== undefined) {
    updates.push("user_type = ?");
    values.push(data.user_type);
  }
  if (data.company_size !== undefined) {
    updates.push("company_size = ?");
    values.push(data.company_size);
  }
  if (data.enabled_entities !== undefined) {
    updates.push("enabled_entities = ?");
    values.push(JSON.stringify(data.enabled_entities));
  }
  if (data.north_star_metric !== undefined) {
    updates.push("north_star_metric = ?");
    values.push(data.north_star_metric);
  }
  if (data.schema_version !== undefined) {
    updates.push("schema_version = ?");
    values.push(data.schema_version);
  }
  if (data.governance_posture !== undefined) {
    updates.push("governance_posture = ?");
    values.push(JSON.stringify(data.governance_posture));
  }
  if (data.twin_greeting_id !== undefined) {
    updates.push("twin_greeting_id = ?");
    values.push(data.twin_greeting_id);
  }
  if (data.onboarding_complete !== undefined) {
    updates.push("onboarding_complete = ?");
    values.push(data.onboarding_complete);
  }

  updates.push("updated_at = ?");
  values.push(now);
  values.push(tenantId);

  await db
    .prepare(`UPDATE tenant_spine_config SET ${updates.join(", ")} WHERE tenant_id = ?`)
    .bind(...values)
    .run();

  return getTenantSpineConfig(db, tenantId);
}

function parseTenantSpineConfig(row: Record<string, unknown>): TenantSpineConfig {
  return {
    tenant_id: row.tenant_id as string,
    industry: row.industry as string | undefined,
    department: row.department as string | undefined,
    sub_role: row.sub_role as string | undefined,
    user_type: row.user_type as string | undefined,
    company_size: row.company_size as string | undefined,
    enabled_entities: row.enabled_entities ? JSON.parse(row.enabled_entities as string) : undefined,
    north_star_metric: row.north_star_metric as string | undefined,
    schema_version: (row.schema_version as string) || "v2.0",
    governance_posture: row.governance_posture ? JSON.parse(row.governance_posture as string) : undefined,
    twin_greeting_id: row.twin_greeting_id as string | undefined,
    onboarding_complete: (row.onboarding_complete as number) ?? 0,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

// ============ RBAC ============
export async function createRBACUser(
  db: D1Database,
  data: Omit<RBACUser, "created_at">
): Promise<RBACUser> {
  const now = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO rbac_users (user_id, tenant_id, role_id, level, scope, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `
    )
    .bind(data.user_id, data.tenant_id, data.role_id, data.level || null, data.scope || null, now)
    .run();

  return { ...data, created_at: now };
}

export async function createRBACRole(
  db: D1Database,
  data: Omit<RBACRole, "created_at">
): Promise<RBACRole> {
  const now = new Date().toISOString();

  await db
    .prepare(
      `
    INSERT INTO rbac_roles (role_id, tenant_id, name, capabilities, inherits, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `
    )
    .bind(
      data.role_id,
      data.tenant_id,
      data.name || null,
      data.capabilities ? JSON.stringify(data.capabilities) : null,
      data.inherits ? JSON.stringify(data.inherits) : null,
      now
    )
    .run();

  return { ...data, created_at: now };
}

export async function getRBACRole(db: D1Database, roleId: string): Promise<RBACRole | null> {
  const result = await db.prepare("SELECT * FROM rbac_roles WHERE role_id = ?").bind(roleId).first();
  if (!result) return null;
  return {
    role_id: result.role_id as string,
    tenant_id: result.tenant_id as string,
    name: result.name as string | undefined,
    capabilities: result.capabilities ? JSON.parse(result.capabilities as string) : undefined,
    inherits: result.inherits ? JSON.parse(result.inherits as string) : undefined,
    created_at: result.created_at as string,
  };
}
