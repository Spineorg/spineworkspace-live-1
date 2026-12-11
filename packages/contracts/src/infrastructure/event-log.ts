/**
 * Durable event append (Queues today; K2 via adapter when mature).
 */

export interface EventEnvelope {
  type: string;
  payload: unknown;
  correlationId?: string;
  tenantId?: string;
  occurredAt?: string;
}

export interface EventLog {
  append(envelope: EventEnvelope): Promise<void>;
}
