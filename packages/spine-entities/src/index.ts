/**
 * @spineworkspace/spine-entities
 *
 * Canonical entity definitions for the Adaptive Spine.
 * Every MCP and service reads/writes through these types.
 * This is the platform's single vocabulary for operational state.
 */

// ── Entities ──
export type { Connection, ConnectionHealth, ConnectionStatus } from "./connection";
export { createConnection } from "./connection";

export type { Connector, ConnectorCapability, ConnectorStatus } from "./connector";
export { createConnector } from "./connector";

export type { SyncJob, SyncJobStatus, SyncMode, SyncError, SyncMetrics } from "./sync-job";
export { createSyncJob } from "./sync-job";

export type { Webhook, WebhookStatus, WebhookStatistics } from "./webhook";
export { createWebhook } from "./webhook";

export type { Schema } from "./schema";
export { createSchema } from "./schema";

export type { Capability, CapabilityPolicy } from "./capability";
export { createCapability } from "./capability";

export type { TimelineEvent, TimelineEventCategory } from "./timeline";
export { createTimelineEvent } from "./timeline";

export type {
  PlatformEvent,
  EventActor,
  ActorType,
  ReconciliationStatus,
  ProjectionFreshness,
} from "./platform-event";
export { createPlatformEvent } from "./platform-event";

// Generated role×entity coverage from the canonical workbench spreadsheets.
export * from "./generated/role-entity-coverage.js";
