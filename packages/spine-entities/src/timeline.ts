/**
 * Spine Entity — Timeline.
 *
 * An immutable event on the platform timeline.
 * Every significant state change produces a TimelineEvent.
 * This gives Hermes a temporal view of all entity mutations.
 */

/** Event categories. */
export type TimelineEventCategory =
  | "connection"
  | "connector"
  | "sync"
  | "webhook"
  | "schema"
  | "capability"
  | "task"
  | "governance"
  | "system";

/** A canonical TimelineEvent entity. */
export interface TimelineEvent {
  /** Unique identifier. */
  id: string;
  /** Event category. */
  category: TimelineEventCategory;
  /** What happened (e.g. "connection.created", "sync.completed"). */
  action: string;
  /** Entity ID this event relates to. */
  entityId: string;
  /** Entity type (e.g. "Connection", "SyncJob"). */
  entityType: string;
  /** The event payload (entity snapshot or delta). */
  payload: Record<string, unknown>;
  /** Tenant this event belongs to. */
  tenantId: string;
  /** User who triggered this event (null for system events). */
  userId: string | null;
  /** When this event occurred. */
  timestamp: string;
}

/** Create a new TimelineEvent. */
export function createTimelineEvent(
  overrides: Partial<TimelineEvent> & {
    id: string;
    category: TimelineEventCategory;
    action: string;
    entityId: string;
    entityType: string;
    tenantId: string;
  }
): TimelineEvent {
  return {
    payload: {},
    userId: null,
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}
