import { useMemo } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { useOutcome } from "../data/context";
import { useObservations, withObservations } from "../data/observations";
import { Button, DataTable, PageHeader, Panel } from "../ui";
import { EmptyState, GateNotice, Screen, StatusBadge, formatTime } from "./shared";
import { useRouteHref } from "../route";

export function ObservationsScreen() {
  const href = useRouteHref();
  const { outcome } = useOutcome((client) => client.services());
  const { observations, lastProbeAt, canProbe, probe, probing } = useObservations();
  const inventory = outcome?.ok ? outcome.data : null;
  const services = useMemo(() => withObservations(inventory?.services ?? [], observations), [inventory, observations]);
  const answers = services
    .flatMap((service) => [service.observation.health, service.observation.readiness].flatMap((probe) => (probe ? [{ service, probe }] : [])))
    .filter((row) => row.probe.evidence === "http_observed" || row.probe.reason)
    .sort((a, b) => observedAt(b.service.observation.observedAt) - observedAt(a.service.observation.observedAt));
  const probeable = services.filter((service) => service.health || service.readiness).length;

  return (
    <Screen route="observations" outcome={outcome}>
      <PageHeader
        title="Observations"
        description="What each component’s health and readiness endpoints answered, at the moment they were asked. Probes go only to URLs an operator configured on the API, and the answers aren't kept after this session."
        actions={canProbe && inventory ? <Button variant="primary" disabled={probing} onClick={() => void probe()}><RefreshCw size={16} className={probing ? "service-spin" : ""} />{probing ? "Probing…" : "Probe all"}</Button> : undefined}
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="service declarations" />}
      {inventory && <>
        {!canProbe && <p>Service probes need a connected API and operator permission. <a href={href("readiness")}>Review release checks</a></p>}
        <Panel title="Latest answers" meta={lastProbeAt ? `Last probe ${formatTime(lastProbeAt)}` : "No probe has run in this session"} state={answers.length ? "observed" : canProbe ? "not_observed" : "required"}>
          {answers.length === 0
            ? <EmptyState icon={<Activity size={22} aria-hidden="true" />} title="No answers yet">{canProbe ? "Probe the configured services to see what their endpoints report." : "Review sign-in and permission under Release checks before probing."}</EmptyState>
            : <DataTable
                headers={["Observed", "Component", "Endpoint", "HTTP", "Latency", "Reported", "Evidence"]}
                rows={answers.map(({ service, probe }) => [
                  formatTime(service.observation.observedAt),
                  <code>{service.id}</code>,
                  <span className="service-layer">{probe.endpoint}<small>{probe.path}</small></span>,
                  probe.httpStatus ?? "No response",
                  probe.latencyMs === null ? "—" : `${probe.latencyMs} ms`,
                  probe.reportedStatus ?? "No status reported",
                  <StatusBadge state={service.observation.state} />,
                ])}
              />}
        </Panel>
        <Panel title="Probe targets" meta={`${probeable} of ${services.length} components declare a health or readiness endpoint`} state="declared">
          <DataTable
            headers={["Service", "Health", "Readiness", "Evidence"]}
            rows={services.map((service) => [
              <code>{service.id}</code>,
              service.health ? <code>{service.health}</code> : "None",
              service.readiness ? <code>{service.readiness}</code> : "None",
              <StatusBadge state={service.observation.state} />,
            ])}
          />
        </Panel>
      </>}
    </Screen>
  );
}

function observedAt(value: string | null): number {
  return value ? Date.parse(value) : 0;
}
