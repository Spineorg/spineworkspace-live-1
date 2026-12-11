/**
 * Event Contract — Projection Events
 *
 * Canonical event structure for frontend-backend communication.
 * Version: 1.0.0
 */

export interface ProjectionEvent<T = unknown> {
  /** Unique event identifier */
  eventId: string;

  /** Event type identifier */
  eventType: string;

  /** Event schema version */
  eventVersion: string;

  /** Projection this event relates to */
  projectionId: string;

  /** Projection version at time of event */
  projectionVersion: string;

  /** Global sequence number for ordering */
  sequence: number;

  /** Operation type */
  operation: "snapshot" | "insert" | "update" | "remove" | "invalidate" | "rehydrate";

  /** Event payload */
  payload: T;

  /** Distributed trace ID */
  traceId: string;

  /** Correlation ID for request grouping */
  correlationId?: string;

  /** Causation ID linking to originating command */
  causationId?: string;

  /** Event timestamp */
  occurredAt: string;

  /** Tenant context */
  tenantId: string;

  /** Workspace context */
  workspaceId: string;

  /** User context */
  userId: string;
}

export interface EventSubscription {
  eventType: string;
  supportedVersions: string; // semver range
}

export interface EventPublication {
  eventType: string;
  version: string;
}

export interface EventEnvelope<T = unknown> {
  /** Event metadata */
  metadata: EventMetadata;

  /** Event payload */
  event: ProjectionEvent<T>;
}

export interface EventMetadata {
  /** Delivery attempt number */
  attempt: number;

  /** Maximum delivery attempts */
  maxAttempts: number;

  /** Original publish timestamp */
  publishedAt: string;

  /** Dead letter queue flag */
  deadLetter: boolean;

  /** Delivery trace */
  deliveryTrace?: string[];
}
