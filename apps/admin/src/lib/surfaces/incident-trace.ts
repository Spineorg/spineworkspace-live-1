/**
 * End-to-end incident trace.
 *
 * One incident must resolve to: the queue or job that failed, the services
 * involved, the tenants affected, and the recovery evidence. The assembly is a
 * pure function so it can be tested against isolated fixtures; the loader only
 * supplies rows.
 *
 * Nothing is inferred. A link that has no recorded evidence is reported as
 * `unlinked` with the reason, so an operator can see exactly where the chain
 * breaks instead of reading a plausible narrative.
 */

import "server-only";
import { getReadiness, type ReadinessSnapshot } from "@/lib/estate/gateway";
import { readRelation } from "@/lib/estate/spine-db";

export interface IncidentRecord {
  incidentId: string;
  tenantId: string | null;
  title: string;
  severity: string | null;
  status: string | null;
  detectedAt: string | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  affectedServices: string[];
  affectedCustomers: number | null;
  affectedAccounts: string[];
  mttrMinutes: number | null;
  rootCause: string | null;
  remediation: string | null;
}

export interface DeadLetterLink {
  id: string;
  tenantId: string | null;
  correlationId: string | null;
  stage: string | null;
  errorType: string | null;
  errorMessage: string | null;
  attemptCount: number | null;
  status: string | null;
  failedAt: string | null;
  reprocessedAt: string | null;
}

export interface RunLink {
  id: string;
  tenantId: string | null;
  workId: string | null;
  capabilityId: string | null;
  status: string | null;
  currentStage: string | null;
  traceId: string | null;
  startedAt: string | null;
  completedAt: string | null;
  failureReason: string | null;
  verificationRef: string | null;
  reconciliationRef: string | null;
}

export interface ReconciliationLink {
  id: string;
  tenantId: string | null;
  runId: string | null;
  verificationState: string | null;
  reconciliationState: string | null;
  mismatchReason: string | null;
  resolvedAt: string | null;
}

export interface TraceLink<T> {
  state: "linked" | "unlinked";
  reason?: string;
  items: T[];
}

export interface IncidentTrace {
  incidentId: string;
  found: boolean;
  incident: IncidentRecord | null;
  services: {
    name: string;
    probed: boolean;
    healthy: boolean | null;
    httpStatus: number | null;
    latencyMs: number | null;
  }[];
  queue: TraceLink<DeadLetterLink>;
  runs: TraceLink<RunLink>;
  reconciliation: TraceLink<ReconciliationLink>;
  affectedTenants: string[];
  recoveryEvidence: { source: string; detail: string }[];
  observedAt: string;
}

export interface IncidentTraceInput {
  incidentId: string;
  incident: IncidentRecord | null;
  readiness: ReadinessSnapshot;
  deadLetters: DeadLetterLink[];
  runs: RunLink[];
  reconciliations: ReconciliationLink[];
}

function unique(values: (string | null)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

export function assembleIncidentTrace(input: IncidentTraceInput): IncidentTrace {
  const { incident } = input;

  if (!incident) {
    return {
      incidentId: input.incidentId,
      found: false,
      incident: null,
      services: [],
      queue: { state: "unlinked", reason: "No incident record to trace from.", items: [] },
      runs: { state: "unlinked", reason: "No incident record to trace from.", items: [] },
      reconciliation: {
        state: "unlinked",
        reason: "No incident record to trace from.",
        items: [],
      },
      affectedTenants: [],
      recoveryEvidence: [],
      observedAt: new Date().toISOString(),
    };
  }

  const affectedTenants = unique([
    incident.tenantId,
    ...input.deadLetters.map((row) => row.tenantId),
    ...input.runs.map((row) => row.tenantId),
  ]);

  const services = incident.affectedServices.map((name) => {
    const probe = input.readiness.services.find((service) => service.name === name);
    return {
      name,
      probed: Boolean(probe),
      healthy: probe ? probe.healthy : null,
      httpStatus: probe?.httpStatus ?? null,
      latencyMs: probe?.latencyMs ?? null,
    };
  });

  const queue: TraceLink<DeadLetterLink> =
    input.deadLetters.length > 0
      ? { state: "linked", items: input.deadLetters }
      : {
          state: "unlinked",
          reason:
            "No dead-letter record references this incident's tenants or correlation ids.",
          items: [],
        };

  const runs: TraceLink<RunLink> =
    input.runs.length > 0
      ? { state: "linked", items: input.runs }
      : {
          state: "unlinked",
          reason: "No continuity run references this incident's tenants.",
          items: [],
        };

  const reconciliation: TraceLink<ReconciliationLink> =
    input.reconciliations.length > 0
      ? { state: "linked", items: input.reconciliations }
      : {
          state: "unlinked",
          reason: "No reconciliation record references the traced runs.",
          items: [],
        };

  const recoveryEvidence: { source: string; detail: string }[] = [];
  if (incident.resolvedAt) {
    recoveryEvidence.push({
      source: "public.engineering_incidents.resolved_at",
      detail: `Incident recorded resolved at ${incident.resolvedAt}.`,
    });
  }
  if (incident.remediation) {
    recoveryEvidence.push({
      source: "public.engineering_incidents.remediation",
      detail: incident.remediation,
    });
  }
  for (const letter of input.deadLetters) {
    if (letter.reprocessedAt) {
      recoveryEvidence.push({
        source: `public.sync_dead_letter_queue:${letter.id}`,
        detail: `Reprocessed at ${letter.reprocessedAt}.`,
      });
    }
  }
  for (const record of input.reconciliations) {
    if (record.resolvedAt) {
      recoveryEvidence.push({
        source: `spine.reconciliation_records:${record.id}`,
        detail: `Reconciled at ${record.resolvedAt} (${record.reconciliationState ?? "state not recorded"}).`,
      });
    }
  }
  if (recoveryEvidence.length === 0) {
    recoveryEvidence.push({
      source: "none",
      detail:
        "No recovery evidence is recorded for this incident. It is not verified as recovered.",
    });
  }

  return {
    incidentId: input.incidentId,
    found: true,
    incident,
    services,
    queue,
    runs,
    reconciliation,
    affectedTenants,
    recoveryEvidence,
    observedAt: new Date().toISOString(),
  };
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function asIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }
  return null;
}

export async function loadIncidentTrace(incidentId: string): Promise<IncidentTrace> {
  const [incidentPage, deadLetterPage, runPage, reconciliationPage, readiness] = await Promise.all([
    readRelation("engineeringIncidents", 200),
    readRelation("deadLetterQueue", 200),
    readRelation("continuityRuns", 200),
    readRelation("reconciliationRecords", 200),
    getReadiness(),
  ]);

  const incidentRow = incidentPage.rows.find(
    (row) => asString(row.incident_id) === incidentId
  );

  const incident: IncidentRecord | null = incidentRow
    ? {
        incidentId: asString(incidentRow.incident_id) ?? incidentId,
        tenantId: asString(incidentRow.tenant_id),
        title: asString(incidentRow.title) ?? "(untitled incident)",
        severity: asString(incidentRow.severity),
        status: asString(incidentRow.status),
        detectedAt: asIso(incidentRow.detected_at),
        acknowledgedAt: asIso(incidentRow.acknowledged_at),
        resolvedAt: asIso(incidentRow.resolved_at),
        affectedServices: asStringArray(incidentRow.affected_services),
        affectedCustomers: asNumber(incidentRow.affected_customers),
        affectedAccounts: asStringArray(incidentRow.affected_accounts),
        mttrMinutes: asNumber(incidentRow.mttr_minutes),
        rootCause: asString(incidentRow.root_cause),
        remediation: asString(incidentRow.remediation),
      }
    : null;

  const incidentTenant = incident?.tenantId ?? null;

  const deadLetters: DeadLetterLink[] = deadLetterPage.rows
    .filter((row) => !incidentTenant || asString(row.tenant_id) === incidentTenant)
    .map((row) => ({
      id: asString(row.id) ?? "",
      tenantId: asString(row.tenant_id),
      correlationId: asString(row.correlation_id),
      stage: asString(row.stage),
      errorType: asString(row.error_type),
      errorMessage: asString(row.error_message),
      attemptCount: asNumber(row.attempt_count),
      status: asString(row.status),
      failedAt: asIso(row.failed_at),
      reprocessedAt: asIso(row.reprocessed_at),
    }));

  const runs: RunLink[] = runPage.rows
    .filter((row) => !incidentTenant || asString(row.tenant_id) === incidentTenant)
    .map((row) => ({
      id: asString(row.id) ?? "",
      tenantId: asString(row.tenant_id),
      workId: asString(row.work_id),
      capabilityId: asString(row.capability_id),
      status: asString(row.status),
      currentStage: asString(row.current_stage),
      traceId: asString(row.trace_id),
      startedAt: asIso(row.started_at),
      completedAt: asIso(row.completed_at),
      failureReason: asString(row.failure_reason),
      verificationRef: asString(row.verification_ref),
      reconciliationRef: asString(row.reconciliation_ref),
    }));

  const runIds = new Set(runs.map((run) => run.id));
  const reconciliations: ReconciliationLink[] = reconciliationPage.rows
    .filter((row) => {
      const runId = asString(row.run_id);
      return runId !== null && runIds.has(runId);
    })
    .map((row) => ({
      id: asString(row.id) ?? "",
      tenantId: asString(row.tenant_id),
      runId: asString(row.run_id),
      verificationState: asString(row.verification_state),
      reconciliationState: asString(row.reconciliation_state),
      mismatchReason: asString(row.mismatch_reason),
      resolvedAt: asIso(row.resolved_at),
    }));

  return assembleIncidentTrace({
    incidentId,
    incident,
    readiness,
    deadLetters,
    runs,
    reconciliations,
  });
}
