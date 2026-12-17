/**
 * Spine Entity — Webhook.
 *
 * A registered webhook handler. Describes what events a connector
 * receives and where they are routed.
 */

export type WebhookStatus = "active" | "paused" | "error" | "deleted";

/** A canonical Webhook entity. */
export interface Webhook {
  /** Unique identifier (e.g. "whk_github_push_abc123"). */
  id: string;
  /** Connector this webhook belongs to. */
  connectorId: string;
  /** Provider this webhook receives events from. */
  provider: string;
  /** Webhook event type (e.g. "push", "pull_request"). */
  eventType: string;
  /** URL this webhook is registered at. */
  endpoint: string;
  /** Current status. */
  status: WebhookStatus;
  /** Secret for signature verification. */
  secret: string | null;
  /** Events this webhook is configured to receive. */
  events: string[];
  /** Timestamp of last event received. */
  lastReceived: string | null;
  /** Processing statistics. */
  statistics: WebhookStatistics;
  /** Tenant this webhook belongs to. */
  tenantId: string;
  /** Timestamp of creation. */
  createdAt: string;
}

/** Webhook processing statistics. */
export interface WebhookStatistics {
  totalEvents: number;
  successfulEvents: number;
  failedEvents: number;
  avgProcessingMs: number;
}

/** Create a new Webhook with defaults. */
export function createWebhook(
  overrides: Partial<Webhook> & {
    id: string;
    connectorId: string;
    provider: string;
    eventType: string;
    endpoint: string;
    tenantId: string;
  }
): Webhook {
  return {
    status: "active",
    secret: null,
    events: [overrides.eventType],
    lastReceived: null,
    statistics: { totalEvents: 0, successfulEvents: 0, failedEvents: 0, avgProcessingMs: 0 },
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}
