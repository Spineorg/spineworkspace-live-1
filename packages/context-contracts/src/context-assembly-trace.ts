/** 08.12 Context Assembly observability. Traces are derived evidence, never source truth. */

export const CONTEXT_ASSEMBLY_TRACE_STATUSES = [
  "assembled",
  "denied",
  "failed",
  "auth_failure",
] as const;

export type ContextAssemblyTraceStatus = (typeof CONTEXT_ASSEMBLY_TRACE_STATUSES)[number];

export interface ContextAssemblyTrace {
  fetchRunId: string;
  tenantId: string;
  principalId: string;
  contextId?: string;
  status: ContextAssemblyTraceStatus;
  latencyMs: number;
  exclusions: string[];
  configSha: string | null;
  configAuthority: string;
  missReason?: string;
  authFailure?: string;
  startedAt: string;
  completedAt: string;
}

export interface ContextInvalidationTrace {
  eventId: string;
  tenantId: string;
  cause: string;
  workId?: string;
  entityId?: string;
  createdAt: string;
}

export interface ContextAssemblyDashboard {
  tenantId: string;
  traces: ContextAssemblyTrace[];
  invalidations: ContextInvalidationTrace[];
}

const STATUS_SET = new Set<string>(CONTEXT_ASSEMBLY_TRACE_STATUSES);

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function parseContextAssemblyTrace(input: unknown): ContextAssemblyTrace | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const fetchRunId = asString(record.fetchRunId);
  const tenantId = asString(record.tenantId);
  const principalId = asString(record.principalId);
  const status = asString(record.status);
  const startedAt = asString(record.startedAt);
  const completedAt = asString(record.completedAt);
  const configAuthority = asString(record.configAuthority) ?? "unknown";
  if (!fetchRunId || !tenantId || !principalId || !status || !startedAt || !completedAt) return null;
  if (!STATUS_SET.has(status)) return null;
  if (typeof record.latencyMs !== "number" || !Number.isFinite(record.latencyMs) || record.latencyMs < 0) {
    return null;
  }
  const exclusions = Array.isArray(record.exclusions)
    ? record.exclusions.filter((item): item is string => typeof item === "string")
    : [];
  return {
    fetchRunId,
    tenantId,
    principalId,
    ...(asString(record.contextId) ? { contextId: asString(record.contextId) } : {}),
    status: status as ContextAssemblyTraceStatus,
    latencyMs: record.latencyMs,
    exclusions,
    configSha: typeof record.configSha === "string" ? record.configSha : null,
    configAuthority,
    ...(asString(record.missReason) ? { missReason: asString(record.missReason) } : {}),
    ...(asString(record.authFailure) ? { authFailure: asString(record.authFailure) } : {}),
    startedAt,
    completedAt,
  };
}

export function parseContextAssemblyDashboard(
  input: unknown,
  tenantId: string
): ContextAssemblyDashboard | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  if (asString(record.tenantId) !== tenantId) return null;
  if (!Array.isArray(record.traces) || !Array.isArray(record.invalidations)) return null;
  const traces = record.traces
    .map(parseContextAssemblyTrace)
    .filter((item): item is ContextAssemblyTrace => item !== null && item.tenantId === tenantId);
  const invalidations = record.invalidations.flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const row = item as Record<string, unknown>;
        const eventId = asString(row.eventId);
        const cause = asString(row.cause);
        const createdAt = asString(row.createdAt);
        if (!eventId || !cause || !createdAt) return [];
        if (asString(row.tenantId) !== tenantId) return [];
        return [
          {
            eventId,
            tenantId,
            cause,
            ...(asString(row.workId) ? { workId: asString(row.workId) } : {}),
            ...(asString(row.entityId) ? { entityId: asString(row.entityId) } : {}),
            createdAt,
          } satisfies ContextInvalidationTrace,
        ];
      });
  return { tenantId, traces, invalidations };
}
