import Link from "next/link";
import {
  Banner,
  EvidenceList,
  EvidenceRef,
  Field,
  FieldGroup,
  KPI,
  KPIGrid,
  PageHeader,
  Panel,
  PlatformBadge,
} from "@spineworkspace/design-system/primitives";
import { DenialScreen } from "@/components/denial-screen";
import { requireScope } from "@spineworkspace/operator-auth/authority";
import { resolveOperatorForPage } from "@spineworkspace/operator-auth/server-session";
import { loadIncidentTrace } from "@/lib/surfaces/incident-trace";

export const dynamic = "force-dynamic";

export default async function IncidentTracePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolution = await resolveOperatorForPage();
  if (!resolution.ok) return <DenialScreen denial={resolution} />;

  const denial = requireScope(resolution, "estate:read");
  if (denial) return <DenialScreen denial={denial} />;

  const { id } = await params;
  const trace = await loadIncidentTrace(id);

  return (
    <div className="flex flex-col">
      <PageHeader
        title={trace.incident?.title ?? "Incident not found"}
        description="End-to-end trace: the queue or job that failed, the services involved, the tenants affected, and the recovery evidence recorded."
        breadcrumb={
          <span className="inline-flex items-center gap-2">
            <Link href="/incidents" className="underline-offset-2 hover:underline">
              Incidents
            </Link>
            <span aria-hidden>·</span>
            <span className="font-mono">{trace.incidentId}</span>
          </span>
        }
        actions={
          <PlatformBadge tone={trace.found ? "info" : "warning"}>
            {trace.found ? "traced" : "no record"}
          </PlatformBadge>
        }
      />

      <div className="flex flex-col gap-4 px-4 py-5 lg:px-6">
        {!trace.found ? (
          <Banner variant="warning" title="No incident record with this id">
            public.engineering_incidents holds no row for {trace.incidentId}. The trace cannot be
            assembled without a record to trace from, so nothing is inferred.
          </Banner>
        ) : null}

        {trace.found ? (
          <>
            <KPIGrid>
              <KPI
                label="Severity"
                value={trace.incident?.severity ?? "not recorded"}
                tone={
                  trace.incident?.severity === "critical"
                    ? "danger"
                    : trace.incident?.severity === "high"
                      ? "warning"
                      : "neutral"
                }
              />
              <KPI
                label="Status"
                value={trace.incident?.status ?? "not recorded"}
                tone={trace.incident?.resolvedAt ? "success" : "warning"}
              />
              <KPI
                label="Affected services"
                value={String(trace.services.length)}
                tone={trace.services.some((service) => service.healthy === false) ? "danger" : "info"}
              />
              <KPI
                label="Affected tenants"
                value={String(trace.affectedTenants.length)}
                tone={trace.affectedTenants.length > 0 ? "warning" : "neutral"}
              />
            </KPIGrid>

            <Panel title="Incident record">
              <FieldGroup columns={2}>
                <Field label="incident id" value={trace.incident?.incidentId ?? "—"} mono />
                <Field label="tenant" value={trace.incident?.tenantId ?? "not recorded"} mono />
                <Field label="detected" value={trace.incident?.detectedAt ?? "—"} mono />
                <Field label="acknowledged" value={trace.incident?.acknowledgedAt ?? "—"} mono />
                <Field label="resolved" value={trace.incident?.resolvedAt ?? "—"} mono />
                <Field
                  label="mttr (minutes)"
                  value={trace.incident?.mttrMinutes === null ? "—" : String(trace.incident?.mttrMinutes)}
                  mono
                />
                <Field label="root cause" value={trace.incident?.rootCause ?? "not recorded"} />
                <Field label="remediation" value={trace.incident?.remediation ?? "not recorded"} />
              </FieldGroup>
            </Panel>

            <Panel
              title="Services involved"
              description="Each affected service, matched against the gateway's live readiness probe."
            >
              {trace.services.length === 0 ? (
                <p className="px-4 py-6 text-sm text-muted-foreground">
                  The incident record names no affected services.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="console-table">
                    <caption className="sr-only">Services involved in this incident</caption>
                    <thead>
                      <tr>
                        <th scope="col">service</th>
                        <th scope="col">probed</th>
                        <th scope="col">healthy</th>
                        <th scope="col">http</th>
                        <th scope="col">latency (ms)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.services.map((service) => (
                        <tr key={service.name}>
                          <td>{service.name}</td>
                          <td>{service.probed ? "yes" : "no"}</td>
                          <td>
                            {service.healthy === null ? "—" : service.healthy ? "yes" : "no"}
                          </td>
                          <td className="font-mono text-[12px]">{service.httpStatus ?? "—"}</td>
                          <td className="font-mono text-[12px]">{service.latencyMs ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel
              title="Queue and job"
              description="Dead-letter records for the affected tenants."
              actions={
                <PlatformBadge tone={trace.queue.state === "linked" ? "success" : "warning"}>
                  {trace.queue.state}
                </PlatformBadge>
              }
            >
              {trace.queue.state === "unlinked" ? (
                <p className="px-4 py-6 text-sm text-muted-foreground">{trace.queue.reason}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="console-table">
                    <caption className="sr-only">Dead-letter records linked to this incident</caption>
                    <thead>
                      <tr>
                        <th scope="col">id</th>
                        <th scope="col">stage</th>
                        <th scope="col">error</th>
                        <th scope="col">attempts</th>
                        <th scope="col">status</th>
                        <th scope="col">failed</th>
                        <th scope="col">reprocessed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.queue.items.map((item) => (
                        <tr key={item.id}>
                          <td className="font-mono text-[12px]">{item.id}</td>
                          <td>{item.stage ?? "—"}</td>
                          <td>{item.errorType ?? item.errorMessage ?? "—"}</td>
                          <td className="font-mono text-[12px]">{item.attemptCount ?? "—"}</td>
                          <td>{item.status ?? "—"}</td>
                          <td className="font-mono text-[12px]">{item.failedAt ?? "—"}</td>
                          <td className="font-mono text-[12px]">{item.reprocessedAt ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel
              title="Executions"
              description="Continuity runs for the affected tenants."
              actions={
                <PlatformBadge tone={trace.runs.state === "linked" ? "success" : "warning"}>
                  {trace.runs.state}
                </PlatformBadge>
              }
            >
              {trace.runs.state === "unlinked" ? (
                <p className="px-4 py-6 text-sm text-muted-foreground">{trace.runs.reason}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="console-table">
                    <caption className="sr-only">Continuity runs linked to this incident</caption>
                    <thead>
                      <tr>
                        <th scope="col">run</th>
                        <th scope="col">capability</th>
                        <th scope="col">stage</th>
                        <th scope="col">status</th>
                        <th scope="col">verification</th>
                        <th scope="col">reconciliation</th>
                        <th scope="col">failure</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.runs.items.map((run) => (
                        <tr key={run.id}>
                          <td className="font-mono text-[12px]">{run.id}</td>
                          <td className="font-mono text-[12px]">{run.capabilityId ?? "—"}</td>
                          <td>{run.currentStage ?? "—"}</td>
                          <td>{run.status ?? "—"}</td>
                          <td className="font-mono text-[12px]">{run.verificationRef ?? "—"}</td>
                          <td className="font-mono text-[12px]">{run.reconciliationRef ?? "—"}</td>
                          <td>{run.failureReason ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel
              title="Reconciliation"
              description="Verification and reconciliation outcomes for the traced runs."
              actions={
                <PlatformBadge
                  tone={trace.reconciliation.state === "linked" ? "success" : "warning"}
                >
                  {trace.reconciliation.state}
                </PlatformBadge>
              }
            >
              {trace.reconciliation.state === "unlinked" ? (
                <p className="px-4 py-6 text-sm text-muted-foreground">
                  {trace.reconciliation.reason}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="console-table">
                    <caption className="sr-only">Reconciliation records for this incident</caption>
                    <thead>
                      <tr>
                        <th scope="col">id</th>
                        <th scope="col">verification</th>
                        <th scope="col">reconciliation</th>
                        <th scope="col">mismatch</th>
                        <th scope="col">resolved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {trace.reconciliation.items.map((record) => (
                        <tr key={record.id}>
                          <td className="font-mono text-[12px]">{record.id}</td>
                          <td>{record.verificationState ?? "—"}</td>
                          <td>{record.reconciliationState ?? "—"}</td>
                          <td>{record.mismatchReason ?? "—"}</td>
                          <td className="font-mono text-[12px]">{record.resolvedAt ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel
              title="Recovery evidence"
              description="What is recorded as evidence that this incident recovered. Absence of evidence is stated, not assumed away."
            >
              <EvidenceList>
                {trace.recoveryEvidence.map((entry, index) => (
                  <EvidenceRef key={`${entry.source}-${index}`} source={entry.source}>
                    <span>{entry.detail}</span>
                  </EvidenceRef>
                ))}
              </EvidenceList>
            </Panel>
          </>
        ) : null}
      </div>
    </div>
  );
}
