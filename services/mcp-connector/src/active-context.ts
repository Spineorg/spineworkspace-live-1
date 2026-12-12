/**
 * Active Work Context persistence for IW-Spine-Network.
 *
 * This stores the latest bounded work reference per authenticated user. It is
 * intentionally not a memory store and never accepts a prompt, authority, or
 * arbitrary canonical data from the browser.
 */

import { z } from "zod";

const ContextEventTypeSchema = z.enum([
  "view.opened",
  "entity.focused",
  "entity.changed",
  "field.changed",
  "work.opened",
  "work.completed",
  "meeting.opened",
  "decision.recorded",
  "evidence.attached",
  "capability.considered",
]);

const MetadataSchema = z
  .object({
    domain: z.string().max(120).optional(),
    view: z.string().max(120).optional(),
    entityName: z.string().max(240).optional(),
    workState: z.string().max(120).optional(),
    source: z.string().max(120).optional(),
    fitScore: z.number().finite().min(0).max(100).optional(),
    interaction: z.enum(["ask", "assign", "assist", "report"]).optional(),
    explicitAsk: z.boolean().optional(),
    field: z.string().max(160).optional(),
    evidenceKind: z.string().max(120).optional(),
    sourceReference: z.string().url().max(1000).optional(),
    sourceObservedAt: z.string().datetime().optional(),
    relatedReferences: z
      .array(
        z
          .object({
            type: z.string().min(1).max(120),
            id: z.string().min(1).max(240),
            source: z.string().min(1).max(120),
            referenceUrl: z.string().url().max(1000),
            observedAt: z.string().datetime(),
          })
          .strict()
      )
      .max(20)
      .optional(),
  })
  .strict();

/** Browser identity fields are intentionally ignored by the service. */
export const ActiveContextEventSchema = z
  .object({
    eventId: z.string().min(1).max(160),
    route: z.string().min(1).max(500),
    viewId: z.string().min(1).max(160),
    contextType: z.string().max(120).optional(),
    contextId: z.string().max(240).optional(),
    entityType: z.string().max(120).optional(),
    entityId: z.string().max(240).optional(),
    workId: z.string().max(240).optional(),
    eventType: ContextEventTypeSchema,
    occurredAt: z.string().datetime(),
    correlationId: z.string().max(160).optional(),
    metadata: MetadataSchema.optional(),
  })
  .strip();

export type ActiveContextEvent = z.infer<typeof ActiveContextEventSchema>;

export interface StoredActiveContext extends ActiveContextEvent {
  tenantId: string;
  userId: string;
  role: string;
  department?: string;
  contextId: string;
  updatedAt: string;
  expiresAt: string;
}

function deriveContextId(event: ActiveContextEvent): string {
  if (event.contextId) return event.contextId;
  if (event.entityType && event.entityId) return `${event.entityType}:${event.entityId}`;
  if (event.workId) return `work:${event.workId}`;
  return `view:${event.viewId}`;
}

function parseMetadata(value: string | null): ActiveContextEvent["metadata"] {
  if (!value) return undefined;
  try {
    return MetadataSchema.parse(JSON.parse(value));
  } catch {
    return undefined;
  }
}

export async function upsertActiveContext(
  db: D1Database,
  actor: { tenantId: string; userId: string; role: string; department?: string },
  event: ActiveContextEvent,
  ttlMs = 8 * 60 * 60 * 1000
): Promise<StoredActiveContext> {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const contextId = deriveContextId(event);

  await db
    .prepare(
      `INSERT INTO active_work_context (
         tenant_id, user_id, context_id, role, department, route, view_id,
         context_type, entity_type, entity_id, work_id, event_type, event_id,
         occurred_at, correlation_id, metadata, updated_at, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tenant_id, user_id) DO UPDATE SET
         context_id = excluded.context_id,
         role = excluded.role,
         department = excluded.department,
         route = excluded.route,
         view_id = excluded.view_id,
         context_type = excluded.context_type,
         entity_type = excluded.entity_type,
         entity_id = excluded.entity_id,
         work_id = excluded.work_id,
         event_type = excluded.event_type,
         event_id = excluded.event_id,
         occurred_at = excluded.occurred_at,
         correlation_id = excluded.correlation_id,
         metadata = excluded.metadata,
         updated_at = excluded.updated_at,
         expires_at = excluded.expires_at`
    )
    .bind(
      actor.tenantId,
      actor.userId,
      contextId,
      actor.role,
      actor.department || null,
      event.route,
      event.viewId,
      event.contextType || null,
      event.entityType || null,
      event.entityId || null,
      event.workId || null,
      event.eventType,
      event.eventId,
      event.occurredAt,
      event.correlationId || null,
      JSON.stringify(event.metadata || {}),
      now,
      expiresAt
    )
    .run();

  return {
    ...event,
    tenantId: actor.tenantId,
    userId: actor.userId,
    role: actor.role,
    department: actor.department,
    contextId,
    updatedAt: now,
    expiresAt,
  };
}

export async function getActiveContext(
  db: D1Database,
  actor: { tenantId: string; userId: string }
): Promise<StoredActiveContext | null> {
  try {
    const row = await db
      .prepare(
        `SELECT tenant_id, user_id, context_id, role, department, route, view_id,
                context_type, entity_type, entity_id, work_id, event_type, event_id,
                occurred_at, correlation_id, metadata, updated_at, expires_at
           FROM active_work_context
          WHERE tenant_id = ? AND user_id = ? AND expires_at > ?
          LIMIT 1`
      )
      .bind(actor.tenantId, actor.userId, new Date().toISOString())
      .first<Record<string, string | null>>();

    if (!row) return null;

  return {
    tenantId: row.tenant_id || actor.tenantId,
    userId: row.user_id || actor.userId,
    contextId: row.context_id || "",
    role: row.role || "member",
    department: row.department || undefined,
    route: row.route || "/",
    viewId: row.view_id || "workspace",
    contextType: row.context_type || undefined,
    entityType: row.entity_type || undefined,
    entityId: row.entity_id || undefined,
    workId: row.work_id || undefined,
    eventType: ContextEventTypeSchema.parse(row.event_type),
    eventId: row.event_id || "",
    occurredAt: row.occurred_at || row.updated_at || new Date().toISOString(),
    correlationId: row.correlation_id || undefined,
    metadata: parseMetadata(row.metadata),
    updatedAt: row.updated_at || new Date().toISOString(),
    expiresAt: row.expires_at || new Date().toISOString(),
  };
  } catch {
    return null;
  }
}
