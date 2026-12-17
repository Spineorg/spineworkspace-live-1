import { useMemo, useState } from "react";
import type { ProbeState, ServiceLayer } from "@spineworkspace/service-management/inventory";
import { useClient, useOutcome } from "../data/context";
import { loadMap } from "../data/map";
import { useObservations, withObservations } from "../data/observations";
import { DataTable, Notice, PageHeader, Panel } from "../ui";
import { ServiceDetails } from "./details";
import { GateNotice, Screen, probeTone } from "./shared";
import { useRouteHref } from "../route";

const evidenceClasses: { id: string; label: string; states: ProbeState[]; meaning: string }[] = [
  { id: "healthy", label: "Healthy", states: ["healthy"], meaning: "Answered on every endpoint and reported itself healthy." },
  { id: "reachable", label: "Reachable", states: ["reachable"], meaning: "Answered, but reported no health status." },
  { id: "attention", label: "Needs attention", states: ["degraded", "unavailable", "mismatch", "configuration_invalid"], meaning: "Partly or not answering, answering as another service, or configured with an invalid URL." },
  { id: "unprobed", label: "Not probed", states: ["not_configured"], meaning: "Declared only: no observation URL is configured, or no probe has run." },
  { id: "unsupported", label: "No HTTP probe", states: ["unsupported"], meaning: "Declares no health endpoint, so it can't be probed over HTTP." },
];

const layerOrder: ServiceLayer[] = ["Experience", "Edge", "Identity", "Capability", "Context", "Execution", "Commercial", "Infrastructure"];

export function OverviewScreen() {
  const href = useRouteHref();
  const client = useClient();
  const { outcome } = useOutcome(loadMap);
  const { observations, canProbe, probe, probing } = useObservations();
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const data = outcome?.ok ? outcome.data : null;
  const services = useMemo(() => withObservations(data?.inventory.services ?? [], observations), [data, observations]);
  const counts = evidenceClasses.map((item) => ({ ...item, count: services.filter((service) => item.states.includes(service.observation.state)).length }));
  const layers = layerOrder.map((layer) => ({ layer, members: services.filter((service) => service.layer === layer) })).filter((row) => row.members.length > 0);
  const workers = services.filter((service) => service.workerName).length;
  const external = data?.topology.nodes.filter((node) => !node.inRepository).length ?? 0;
  const details = detailsId ? services.find((service) => service.id === detailsId) ?? null : null;
  const totals = [
    { kind: "microservice", title: "Services", count: services.filter((s) => s.kind === "microservice").length },
    { kind: "application", title: "Applications", count: services.filter((s) => s.kind === "application").length },
    { kind: "infrastructure", title: "Infrastructure", count: services.filter((s) => s.kind === "infrastructure").length },
  ];
  const description = data
    ? `${services.length} components across ${layers.length} runtime layers. ${workers} declare Cloudflare Worker deployments with ${external} external binding targets. A declaration alone does not establish availability.`
    : "The services Spine declares, and how much of that has actually been observed.";

  return (
    <Screen route="overview" outcome={outcome}>
      <PageHeader title="Overview" description={description} actions={<a className="f-button f-primary" href={href("readiness")}>Review release checks</a>} />
      {data && <div className="component-counts">{totals.map(({kind, title, count}) =>
        <a key={kind} href={href("services/" + kind)}><strong>{count}</strong><span>{title}</span></a>)}</div>}
      {client.mode === "preview" && <Notice title="Preview build">This build reads only what the repository declares. Probes, the Cloudflare inventory, model routes and executions need the control-plane API.</Notice>}
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="service declarations" />}
      {data && <>
        <Panel title="Evidence by component" meta={`What is known about each of the ${services.length} declared components`} state={counts.some((item) => ["healthy", "reachable", "attention"].includes(item.id) && item.count > 0) ? "observed" : "declared"}>
          <div className="evidence-bar" role="img" aria-label={counts.filter((item) => item.count).map((item) => `${item.count} ${item.label.toLowerCase()}`).join(", ")}>
            {counts.filter((item) => item.count).map((item) => <span key={item.id} className={`evidence-segment evidence-segment-${item.id}`} style={{ flexGrow: item.count }} />)}
          </div>
          <DataTable
            headers={["Evidence", "Components", "Meaning"]}
            rows={counts.map((item) => [
              <span className="evidence-key"><i className={`evidence-swatch evidence-segment-${item.id}`} aria-hidden="true" />{item.label}</span>,
              <strong className="evidence-count">{item.count}</strong>,
              item.meaning,
            ])}
          />
        </Panel>
        <Panel title="Layers" meta="Select a component for its contract, dependencies and runners" state="declared">
          <div className="layer-list">
            {layers.map((row) => (
              <div key={row.layer} className="layer-row">
                <h3>{row.layer}</h3>
                <ul>
                  {row.members.map((service) => (
                    <li key={service.id}>
                      <button type="button" className="layer-chip" onClick={() => setDetailsId(service.id)}>
                        <span className={`node-dot node-dot-${probeTone(service.observation.state)}`} aria-hidden="true" />
                        {service.id}
                        {service.workerName && <small>Worker</small>}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Runners" meta="Where services are declared to run" state="declared">
          <p className="overview-runners">{`${data.inventory.runners.length} deployment runners and ${data.inventory.workloads.length} workload runners are declared. A declaration isn't a running process.`} <a href={href("runners")}>See runners</a></p>
        </Panel>
      </>}
      {details && data && <ServiceDetails service={details} services={services} runners={data.inventory.runners} onClose={() => setDetailsId(null)} onSelect={setDetailsId} canProbe={canProbe} onProbe={(id) => void probe(id)} probing={probing} />}
    </Screen>
  );
}
