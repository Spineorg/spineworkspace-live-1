/** Public developer DTOs contain no signing material, request bodies or provider credentials. */
export interface DeveloperScope {
  tenantId: string;
  workspaceId: string;
}
export interface DeveloperCheck {
  id: string;
  actorId: string;
  operationId: string;
  method: "GET";
  path: string;
  state: "running" | "completed" | "unavailable";
  statusCode: number | null;
  durationMs: number | null;
  createdAt: string;
  completedAt: string | null;
}
export interface DeveloperWebhook {
  id: string;
  name: string;
  url: string;
  eventType: "developer.check.completed";
  state: "active" | "paused" | "revoked";
  revision: number;
  createdAt: string;
  updatedAt: string;
  signingConfigured: boolean;
}
export interface DeveloperDelivery {
  id: string;
  eventId: string;
  endpointId: string;
  payloadSha256: string;
  state: "queued" | "sending" | "retry" | "held" | "cancelled" | "delivered" | "failed";
  attempts: number;
  createdAt: string;
  deliveredAt: string | null;
  receiptVerified: boolean;
  lastError: string | null;
}
export interface DeveloperConsoleSnapshot {
  scope: DeveloperScope;
  coverage: "console_api_checks";
  asOf: string;
  operations: Array<{ operationId: string; label: string; method: "GET"; path: string }>;
  requests: DeveloperCheck[];
  usage: {
    since: string;
    requests: number;
    completed: number;
    errors: number;
    averageDurationMs: number | null;
  };
  webhookRuntime: {
    available: boolean;
    allowedOrigins: string[];
    eventTypes: ["developer.check.completed"];
  };
  webhooks: DeveloperWebhook[];
  deliveries: DeveloperDelivery[];
}
export function developerScopeMatches(value: unknown, expected: DeveloperScope): boolean {
  if (
    !value ||
    typeof value !== "object" ||
    !("scope" in value) ||
    !value.scope ||
    typeof value.scope !== "object"
  )
    return false;
  return (
    "tenantId" in value.scope &&
    "workspaceId" in value.scope &&
    value.scope.tenantId === expected.tenantId &&
    value.scope.workspaceId === expected.workspaceId
  );
}

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid_developer_record");
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => {
  if (typeof value !== "string" || value.length > 4096) throw new Error("invalid_developer_text");
  return value;
};
const number = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new Error("invalid_developer_number");
  return value;
};
const nullableText = (value: unknown): string | null => (value === null ? null : text(value));
const nullableNumber = (value: unknown): number | null => (value === null ? null : number(value));
const choice = <T extends string>(value: unknown, choices: readonly T[]): T => {
  if (typeof value !== "string" || !choices.includes(value as T))
    throw new Error("invalid_developer_state");
  return value as T;
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value) || value.length > 100) throw new Error("invalid_developer_list");
  return value;
};
export function parseDeveloperCheck(value: unknown): DeveloperCheck | null {
  try {
    const row = record(value);
    return {
      id: text(row.id),
      actorId: text(row.actorId),
      operationId: text(row.operationId),
      method: choice(row.method, ["GET"]),
      path: text(row.path),
      state: choice(row.state, ["running", "completed", "unavailable"]),
      statusCode: nullableNumber(row.statusCode),
      durationMs: nullableNumber(row.durationMs),
      createdAt: text(row.createdAt),
      completedAt: nullableText(row.completedAt),
    };
  } catch {
    return null;
  }
}
export function parseDeveloperWebhook(value: unknown): DeveloperWebhook | null {
  try {
    const row = record(value);
    if (typeof row.signingConfigured !== "boolean") return null;
    const url = new URL(text(row.url));
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
      return null;
    return {
      id: text(row.id),
      name: text(row.name),
      url: url.href,
      eventType: choice(row.eventType, ["developer.check.completed"]),
      state: choice(row.state, ["active", "paused", "revoked"]),
      revision: number(row.revision),
      createdAt: text(row.createdAt),
      updatedAt: text(row.updatedAt),
      signingConfigured: row.signingConfigured,
    };
  } catch {
    return null;
  }
}
export function parseDeveloperConsoleSnapshot(
  value: unknown,
  expected: DeveloperScope
): DeveloperConsoleSnapshot | null {
  try {
    if (!developerScopeMatches(value, expected)) return null;
    const body = record(value),
      usage = record(body.usage),
      runtime = record(body.webhookRuntime);
    if (
      body.coverage !== "console_api_checks" ||
      typeof runtime.available !== "boolean" ||
      JSON.stringify(runtime.eventTypes) !== '["developer.check.completed"]'
    )
      return null;
    const requests = array(body.requests).map(parseDeveloperCheck),
      webhooks = array(body.webhooks).map(parseDeveloperWebhook);
    if (requests.some((row) => !row) || webhooks.some((row) => !row)) return null;
    return {
      scope: { ...expected },
      coverage: "console_api_checks",
      asOf: text(body.asOf),
      operations: array(body.operations).map((value) => {
        const row = record(value);
        return {
          operationId: text(row.operationId),
          label: text(row.label),
          method: choice(row.method, ["GET"]),
          path: text(row.path),
        };
      }),
      requests: requests as DeveloperCheck[],
      usage: {
        since: text(usage.since),
        requests: number(usage.requests),
        completed: number(usage.completed),
        errors: number(usage.errors),
        averageDurationMs: nullableNumber(usage.averageDurationMs),
      },
      webhookRuntime: {
        available: runtime.available,
        allowedOrigins: array(runtime.allowedOrigins).map(text),
        eventTypes: ["developer.check.completed"],
      },
      webhooks: webhooks as DeveloperWebhook[],
      deliveries: array(body.deliveries).map((value) => {
        const row = record(value);
        if (typeof row.receiptVerified !== "boolean") throw new Error("invalid_receipt");
        const state = choice(row.state, [
          "queued",
          "sending",
          "retry",
          "held",
          "cancelled",
          "delivered",
          "failed",
        ]);
        if (row.receiptVerified && state !== "delivered") throw new Error("invalid_receipt_state");
        return {
          id: text(row.id),
          eventId: text(row.eventId),
          endpointId: text(row.endpointId),
          payloadSha256: text(row.payloadSha256),
          state,
          attempts: number(row.attempts),
          createdAt: text(row.createdAt),
          deliveredAt: nullableText(row.deliveredAt),
          receiptVerified: row.receiptVerified,
          lastError: nullableText(row.lastError),
        };
      }),
    };
  } catch {
    return null;
  }
}
