/**
 * Spine Entity — Platform Event.
 *
 * The canonical cross-service event envelope.
 * Every event published through the transactional outbox or consumed
 * from Cloudflare Queues must conform to this shape.
 *
 * Authority: SPEC_AMENDMENTS_v1.md, Amendment 10
 */

export type ActorType = "user" | "agent" | "system" | "mcp_client";

export interface EventActor {
  readonly actorId: string;
  readonly actorType: ActorType;
}

export interface PlatformEvent<TType extends string = string, TPayload = unknown> {
  readonly eventId: string;
  readonly eventType: TType;
  readonly eventVersion: number;

  readonly tenantId: string;
  readonly workspaceId?: string;

  readonly aggregateType?: string;
  readonly aggregateId?: string;

  readonly causationId?: string;
  readonly correlationId: string;
  readonly commandId?: string;

  readonly actor?: EventActor;

  readonly payload: TPayload;
  readonly occurredAt: string;
  readonly producer: string;
}

export function createPlatformEvent<TType extends string, TPayload>(
  overrides: Omit<PlatformEvent<TType, TPayload>, "occurredAt"> & {
    occurredAt?: string;
  }
): PlatformEvent<TType, TPayload> {
  return {
    occurredAt: new Date().toISOString(),
    ...overrides,
  };
}

export type ReconciliationStatus =
  | "VERIFIED"
  | "PARTIALLY_VERIFIED"
  | "FAILED"
  | "COMPENSATION_REQUIRED"
  | "COMPENSATED"
  | "COMPENSATION_FAILED";

export interface ProjectionFreshness {
  readonly freshness: "CURRENT" | "STALE";
  readonly staleSince?: string;
  readonly staleReason?: string;
}
