import { describe, expect, it } from "vitest";
import {
  assembleIncidentTrace,
  type DeadLetterLink,
  type IncidentRecord,
  type IncidentTraceInput,
  type ReconciliationLink,
  type RunLink,
} from "./incident-trace";
import type { ReadinessSnapshot } from "@/lib/estate/gateway";

const readiness: ReadinessSnapshot = {
  configured: true,
  reachable: true,
  httpStatus: 503,
  status: "degraded",
  observedAt: "2026-11-05T00:00:00.000Z",
  services: [
    { name: "pipeline", healthy: true, latencyMs: 164, httpStatus: 200 },
    { name: "hub-controller", healthy: false, latencyMs: 59, httpStatus: 404 },
  ],
};

const incident: IncidentRecord = {
  incidentId: "inc-1",
  tenantId: "tenant-a",
  title: "Pipeline promotion stalled",
  severity: "high",
  status: "resolved",
  detectedAt: "2026-11-04T10:00:00.000Z",
  acknowledgedAt: "2026-11-04T10:05:00.000Z",
  resolvedAt: "2026-11-04T11:00:00.000Z",
  affectedServices: ["pipeline", "hub-controller", "not-probed"],
  affectedCustomers: 3,
  affectedAccounts: ["acct-1"],
  mttrMinutes: 60,
  rootCause: "dead-letter backlog",
  remediation: "reprocessed the backlog",
};

const deadLetter: DeadLetterLink = {
  id: "dl-1",
  tenantId: "tenant-a",
  correlationId: "corr-1",
  stage: "promotion",
  errorType: "timeout",
  errorMessage: "provider did not answer",
  attemptCount: 3,
  status: "failed",
  failedAt: "2026-11-04T10:01:00.000Z",
  reprocessedAt: "2026-11-04T10:40:00.000Z",
};

const run: RunLink = {
  id: "run-1",
  tenantId: "tenant-a",
  workId: "work-1",
  capabilityId: "cap-1",
  status: "completed",
  currentStage: "reconciled",
  traceId: "trace-1",
  startedAt: "2026-11-04T10:00:30.000Z",
  completedAt: "2026-11-04T10:30:00.000Z",
  failureReason: null,
  verificationRef: "ver-1",
  reconciliationRef: "rec-1",
};

const reconciliation: ReconciliationLink = {
  id: "rec-1",
  tenantId: "tenant-a",
  runId: "run-1",
  verificationState: "verified",
  reconciliationState: "reconciled",
  mismatchReason: null,
  resolvedAt: "2026-11-04T10:35:00.000Z",
};

function input(overrides: Partial<IncidentTraceInput> = {}): IncidentTraceInput {
  return {
    incidentId: "inc-1",
    incident,
    readiness,
    deadLetters: [deadLetter],
    runs: [run],
    reconciliations: [reconciliation],
    ...overrides,
  };
}

describe("assembleIncidentTrace", () => {
  it("traces an incident end to end: queue, services, tenants and recovery evidence", () => {
    const trace = assembleIncidentTrace(input());

    expect(trace.found).toBe(true);
    expect(trace.queue.state).toBe("linked");
    expect(trace.queue.items[0].id).toBe("dl-1");
    expect(trace.runs.state).toBe("linked");
    expect(trace.runs.items[0].id).toBe("run-1");
    expect(trace.reconciliation.state).toBe("linked");
    expect(trace.affectedTenants).toEqual(["tenant-a"]);

    const evidenceSources = trace.recoveryEvidence.map((entry) => entry.source);
    expect(evidenceSources).toContain("public.engineering_incidents.resolved_at");
    expect(evidenceSources).toContain("public.sync_dead_letter_queue:dl-1");
    expect(evidenceSources).toContain("spine.reconciliation_records:rec-1");
  });

  it("matches affected services against the live readiness probe and marks unprobed ones", () => {
    const trace = assembleIncidentTrace(input());
    const byName = new Map(trace.services.map((service) => [service.name, service]));

    expect(byName.get("pipeline")).toMatchObject({ probed: true, healthy: true, httpStatus: 200 });
    expect(byName.get("hub-controller")).toMatchObject({
      probed: true,
      healthy: false,
      httpStatus: 404,
    });
    expect(byName.get("not-probed")).toMatchObject({ probed: false, healthy: null });
  });

  it("reports a missing incident as not found without inventing a chain", () => {
    const trace = assembleIncidentTrace(input({ incident: null }));
    expect(trace.found).toBe(false);
    expect(trace.queue.state).toBe("unlinked");
    expect(trace.runs.state).toBe("unlinked");
    expect(trace.reconciliation.state).toBe("unlinked");
    expect(trace.recoveryEvidence).toHaveLength(0);
  });

  it("marks the queue link unlinked when no dead letter references the incident", () => {
    const trace = assembleIncidentTrace(input({ deadLetters: [] }));
    expect(trace.queue.state).toBe("unlinked");
    expect(trace.queue.reason).toContain("No dead-letter record");
  });

  it("states that recovery is unverified when no recovery evidence is recorded", () => {
    const trace = assembleIncidentTrace(
      input({
        incident: { ...incident, resolvedAt: null, remediation: null },
        deadLetters: [{ ...deadLetter, reprocessedAt: null }],
        reconciliations: [{ ...reconciliation, resolvedAt: null }],
      })
    );
    expect(trace.recoveryEvidence).toHaveLength(1);
    expect(trace.recoveryEvidence[0].source).toBe("none");
    expect(trace.recoveryEvidence[0].detail).toContain("not verified as recovered");
  });

  it("does not treat a provider acknowledgement as reconciliation", () => {
    const trace = assembleIncidentTrace(
      input({ reconciliations: [], runs: [{ ...run, reconciliationRef: null }] })
    );
    expect(trace.reconciliation.state).toBe("unlinked");
    expect(trace.runs.items[0].reconciliationRef).toBeNull();
  });

  it("collects affected tenants from the incident and its linked records", () => {
    const trace = assembleIncidentTrace(
      input({
        incident: { ...incident, tenantId: null },
        deadLetters: [deadLetter, { ...deadLetter, id: "dl-2", tenantId: "tenant-b" }],
        runs: [{ ...run, tenantId: "tenant-c" }],
      })
    );
    expect(trace.affectedTenants.sort()).toEqual(["tenant-a", "tenant-b", "tenant-c"]);
  });
});
