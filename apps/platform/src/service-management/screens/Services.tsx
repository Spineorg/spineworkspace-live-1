import { useEffect, useMemo, useState } from "react";
import { CloudDownload, RefreshCw } from "lucide-react";
import { useOutcome } from "../data/context";
import { useObservations, withObservations } from "../data/observations";
import { useNotify } from "../notify";
import { Button, DataTable, Panel, PageHeader, SearchField } from "../ui";
import { downloadText } from "../utils";
import { ServiceDetails } from "./details";
import { EmptyState, GateNotice, Screen, StatusBadge } from "./shared";
import { hashPath, routeHref, useRouteBase } from "../route";

function selectedKind(base: string) {
  const kind = hashPath(base).split("/")[1];
  return ["application", "microservice", "infrastructure"].includes(kind) ? kind : "all";
}

const attention = ["degraded", "unavailable", "mismatch", "configuration_invalid"];
const answered = ["healthy", "reachable", "degraded"];

export function ServicesScreen() {
  const base = useRouteBase();
  const { outcome } = useOutcome((client) => client.services());
  const { observations, lastProbeAt, canProbe, probe, probing } = useObservations();
  const notify = useNotify();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState(() => selectedKind(base));
  useEffect(() => {
    const update = () => setKind(selectedKind(base));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [base]);
  const [stateFilter, setStateFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const inventory = outcome?.ok ? outcome.data : null;
  const services = useMemo(() => withObservations(inventory?.services ?? [], observations), [inventory, observations]);
  const selected = selectedId ? services.find((service) => service.id === selectedId) ?? null : null;
  const filtered = services.filter((service) => {
    const text = [service.id, service.workerName ?? "", service.owner, service.description, service.contract, service.packageName].join(" ").toLowerCase();
    const matchesQuery = !query || text.includes(query.toLowerCase());
    const matchesKind = kind === "all" || service.kind === kind;
    const state = service.observation.state;
    const matchesState = stateFilter === "all"
      || (stateFilter === "answered" && answered.includes(state))
      || (stateFilter === "attention" && attention.includes(state))
      || (stateFilter === "unprobed" && (state === "not_configured" || state === "unsupported"));
    return matchesQuery && matchesKind && matchesState;
  });

  const exportInventory = () => {
    if (!inventory) return;
    downloadText("service-management-inventory.json", JSON.stringify({
      schemaVersion: inventory.schemaVersion,
      exportedAt: new Date().toISOString(),
      services,
      runners: inventory.runners,
      workloads: inventory.workloads,
      observationPolicy: inventory.observationPolicy,
      lastProbeAt,
    }, null, 2));
    notify("Exported the inventory with this session's observations.");
  };

  return (
    <Screen route="services" outcome={outcome}>
      <PageHeader
        title="Services"
        description="Inspect the applications, services and infrastructure declared in the repository. Probes show which endpoints answered."
        actions={<>
          <Button onClick={exportInventory} disabled={!inventory}><CloudDownload size={16} />Export inventory</Button>
          {canProbe && <Button variant="primary" disabled={probing || !inventory} onClick={() => void probe()}><RefreshCw size={16} className={probing ? "service-spin" : ""} />{probing ? "Probing…" : "Probe all"}</Button>}
        </>}
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="service declarations" />}
      {inventory && (
        <Panel title="Component inventory" meta={`${filtered.length} of ${services.length} components`} state="declared">
          <div className="service-toolbar">
            <SearchField value={query} onChange={setQuery} placeholder="Search by name, Worker, owner or contract" />
            <select aria-label="Filter by kind" value={kind} onChange={(event) => { window.location.hash = routeHref(base, event.target.value === "all" ? "services" : "services/" + event.target.value); }}>
              <option value="all">All kinds</option><option value="microservice">Microservices</option><option value="application">Applications</option><option value="infrastructure">Infrastructure</option>
            </select>
            <select aria-label="Filter by evidence" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
              <option value="all">All evidence</option><option value="answered">Answered a probe</option><option value="attention">Needs attention</option><option value="unprobed">Not probed</option>
            </select>
          </div>
          <DataTable
            headers={["Component", "Layer", "Runs on", "Version", "Evidence", "Action"]}
            rows={filtered.map((service) => [
              <span className="primary-cell"><strong>{service.id}</strong><small>{service.workerName ?? service.packageName}</small></span>,
              <span className="service-layer">{service.layer}<small>{service.kind}</small></span>,
              <span className="service-runner-count">{service.runnerIds.length}<small>{service.runnerIds.length === 1 ? "runner" : "runners"}</small></span>,
              <code>{service.version}</code>,
              <StatusBadge state={service.observation.state} />,
              <Button size="sm" onClick={(event) => { event.stopPropagation(); setSelectedId(service.id); }}>Inspect</Button>,
            ])}
            onRow={(index) => setSelectedId(filtered[index].id)}
            rowLabel={(index) => `Inspect ${filtered[index].id}`}
            rowAttributes={(index) => ({ "data-service-id": filtered[index].id })}
          />
          {filtered.length === 0 && <EmptyState title="No components match these filters">Clear the search or choose all kinds and all evidence.</EmptyState>}
        </Panel>
      )}
      {selected && inventory && <ServiceDetails service={selected} services={services} runners={inventory.runners} onClose={() => setSelectedId(null)} onSelect={setSelectedId} canProbe={canProbe} onProbe={(id) => void probe(id)} probing={probing} />}
    </Screen>
  );
}
