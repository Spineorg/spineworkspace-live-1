import { useMemo, useState } from "react";
import {
  Activity,
  Box,
  CloudDownload,
  Copy,
  ExternalLink,
  Network,
  RefreshCw,
  ServerCog,
} from "lucide-react";
import { trpc } from "../providers/trpc";
import type {
  DeploymentRunner,
  ProbeState,
  ServiceDescriptor,
  ServiceObservation,
  WorkloadRunner,
} from "../../../../contracts/service-management";
import { useFlow } from "./context";
import {
  Button,
  DataTable,
  DefinitionList,
  Metric,
  Modal,
  Notice,
  PageHeader,
  Panel,
  SearchField,
  Tabs,
} from "./ui";
import { copyText, downloadText } from "./utils";
import { CloudflarePanel } from "./CloudflarePanel";
import { ModelDelegationPanel } from "./ModelDelegationPanel";
import "./service-management.css";

const viewItems = ["Services", "Topology", "Runners", "Observations", "Cloudflare", "AI Delegation"];

const stateLabels: Record<ProbeState, string> = {
  healthy: "Healthy",
  reachable: "Reachable",
  degraded: "Degraded",
  unavailable: "Unavailable",
  mismatch: "Identity mismatch",
  not_configured: "Not configured",
  configuration_invalid: "Invalid configuration",
  unsupported: "HTTP probe unsupported",
};

function StatusBadge({ state }: { state: ProbeState }) {
  const tone = state === "healthy" ? "healthy" : state === "reachable" ? "reachable" : ["degraded", "configuration_invalid"].includes(state) ? "pending" : ["unavailable", "mismatch"].includes(state) ? "denied" : "empty";
  return <span className={`service-status service-status-${tone}`}><i />{stateLabels[state]}</span>;
}

const positions: Record<string, [number, number]> = {
  marketing: [100, 70],
  platform: [390, 70],
  workbench: [690, 70],
  gateway: [110, 220],
  "one-auth": [380, 220],
  marketplace: [650, 220],
  "mcp-pool": [920, 220],
  "mcp-connector": [110, 400],
  "spine-fabric": [380, 400],
  execution: [650, 400],
  "payment-gateway": [920, 400],
  database: [380, 545],
};

function ServiceDetails({
  service,
  services,
  runners,
  onClose,
  onSelect,
  onProbe,
  probing,
}: {
  service: ServiceDescriptor;
  services: ServiceDescriptor[];
  runners: DeploymentRunner[];
  onClose: () => void;
  onSelect: (id: string) => void;
  onProbe: (id: string) => void;
  probing: boolean;
}) {
  const linkedRunners = runners.filter((runner) => service.runnerIds.includes(runner.id));
  return (
    <Modal title={service.id} description={`${service.layer} · ${service.kind}`} onClose={onClose} drawer>
      <div className="service-detail-heading">
        <span className="service-detail-icon"><ServerCog size={21} /></span>
        <div><h3>{service.packageName}</h3><p>{service.description}</p></div>
        <StatusBadge state={service.observation.state} />
      </div>
      <Notice title="Read-only service evidence">
        This console never starts, stops, or restarts a runner. Declaration and reachability do not prove production readiness or reconciliation.
      </Notice>
      <DefinitionList items={[
        ["Owner", service.owner],
        ["Contract", <code>{service.contract}</code>],
        ["Version", <code>{service.version}</code>],
        ["Package", <code>{service.packageName}</code>],
        ["Entry", <code>{service.entry}</code>],
        ["Default port", service.port ?? "Not applicable"],
        ["Manifest source", <code>{service.source}</code>],
        ["Observed at", service.observation.observedAt ?? "Not probed"],
      ]} />
      <section className="service-detail-section">
        <h3>Dependencies</h3>
        {service.dependencies.length === 0 && <p className="service-muted">No internal dependency is declared.</p>}
        <div className="service-dependency-list">
          {service.dependencies.map((dependency) => {
            const target = services.find((item) => item.id === dependency.serviceId);
            return <button key={dependency.serviceId} onClick={() => onSelect(dependency.serviceId)}>
              <span><strong>{dependency.serviceId}</strong><small>{dependency.relationship} · {dependency.detail}</small></span>
              {target && <StatusBadge state={target.observation.state} />}
            </button>;
          })}
        </div>
      </section>
      <section className="service-detail-section">
        <h3>Endpoint contracts</h3>
        <div className="service-endpoint-list">
          <div><span>Health</span><code>{service.health ?? "Not exposed"}</code></div>
          <div><span>Readiness</span><code>{service.readiness ?? "Not exposed"}</code></div>
        </div>
      </section>
      <section className="service-detail-section">
        <h3>Runner bindings</h3>
        <div className="service-runner-tags">
          {linkedRunners.map((runner) => <span key={runner.id}>{runner.label}</span>)}
        </div>
      </section>
      {service.observation.state !== "unsupported" && (
        <Button variant="primary" className="full-width" disabled={probing} onClick={() => onProbe(service.id)}>
          <RefreshCw size={14} className={probing ? "service-spin" : ""} />
          {probing ? "Probing service…" : "Probe health & readiness"}
        </Button>
      )}
    </Modal>
  );
}

function RunnerDetails({ runner, onClose, onCopy }: { runner: DeploymentRunner; onClose: () => void; onCopy: (command: string) => void }) {
  return (
    <Modal title={runner.label} description={`${runner.kind} · ${runner.environment}`} onClose={onClose} drawer>
      <Notice title="Declared runner binding">
        Runner state is not inferred from this declaration. Health and process state require separate runtime observation.
      </Notice>
      <DefinitionList items={[
        ["Runner ID", <code>{runner.id}</code>],
        ["Coverage", runner.coverage],
        ["Services", String(runner.serviceIds.length)],
        ["Evidence", runner.evidence],
        ["Environment", runner.environment],
      ]} />
      <p className="service-runner-note">{runner.note}</p>
      <section className="service-detail-section">
        <h3>Covered services</h3>
        <div className="service-runner-tags">{runner.serviceIds.map((id) => <span key={id}>{id}</span>)}</div>
      </section>
      {runner.command && <><pre className="service-command"><code>{runner.command}</code></pre><Button className="full-width" onClick={() => onCopy(runner.command!)}><Copy size={14} />Copy runner command</Button></>}
    </Modal>
  );
}

function WorkloadDetails({ runner, onClose }: { runner: WorkloadRunner; onClose: () => void }) {
  return (
    <Modal title={runner.label} description={runner.owner} onClose={onClose} drawer>
      <Notice title={runner.state === "simulated" ? "Simulated workload" : "Declared workload"}>{runner.note}</Notice>
      <DefinitionList items={[["Entry", <code>{runner.entry}</code>], ["State", runner.state], ["Evidence", <code>{runner.evidence}</code>]]} />
    </Modal>
  );
}

export function ServiceManagementPage() {
  const { notify } = useFlow();
  const inventoryQuery = trpc.platform.serviceManagement.inventory.useQuery();
  const probeMutation = trpc.platform.serviceManagement.probe.useMutation();
  const [view, setView] = useState("Services");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const [observations, setObservations] = useState<Record<string, ServiceObservation>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedRunner, setSelectedRunner] = useState<DeploymentRunner | null>(null);
  const [selectedWorkload, setSelectedWorkload] = useState<WorkloadRunner | null>(null);
  const [showApplications, setShowApplications] = useState(true);
  const [showInfrastructure, setShowInfrastructure] = useState(true);
  const [lastProbeAt, setLastProbeAt] = useState<string | null>(null);

  const inventory = inventoryQuery.data;
  const services = useMemo(() => (inventory?.services ?? []).map((service) => ({
    ...service,
    observation: observations[service.id] ?? service.observation,
  })), [inventory?.services, observations]);
  const selected = selectedId ? services.find((service) => service.id === selectedId) ?? null : null;
  const probing = probeMutation.isPending;

  const probe = async (serviceId?: string) => {
    try {
      const result = await probeMutation.mutateAsync({ serviceId });
      setObservations((current) => {
        const next = { ...current };
        for (const observation of result.observations) next[observation.serviceId] = observation;
        return next;
      });
      setLastProbeAt(result.probedAt);
      notify(result.configuredCount === 0
        ? "No service observation URLs are configured. Declarations remain unprobed."
        : `${result.configuredCount} configured service${result.configuredCount === 1 ? "" : "s"} probed · point-in-time evidence refreshed`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Service probe failed");
    }
  };

  const filtered = services.filter((service) => {
    const matchesQuery = !query || [service.id, service.owner, service.description, service.contract, service.packageName].join(" ").toLowerCase().includes(query.toLowerCase());
    const matchesKind = kind === "all" || service.kind === kind;
    const matchesState = stateFilter === "all"
      || (stateFilter === "observed" && ["healthy", "reachable", "degraded"].includes(service.observation.state))
      || (stateFilter === "attention" && ["degraded", "unavailable", "mismatch", "configuration_invalid"].includes(service.observation.state))
      || (stateFilter === "unprobed" && ["not_configured", "unsupported"].includes(service.observation.state));
    return matchesQuery && matchesKind && matchesState;
  });

  const visibleServices = services.filter((service) => {
    if (service.kind === "application") return showApplications;
    if (service.kind === "infrastructure") return showInfrastructure;
    return true;
  });
  const topologyServices = visibleServices.filter((service) => Object.hasOwn(positions, service.id));
  const inventoryOnlyServices = visibleServices.filter((service) => !Object.hasOwn(positions, service.id));
  const topologyIds = new Set(topologyServices.map((service) => service.id));
  const observedCount = services.filter((service) => ["healthy", "reachable", "degraded"].includes(service.observation.state)).length;
  const issueCount = services.filter((service) => ["degraded", "unavailable", "mismatch", "configuration_invalid"].includes(service.observation.state)).length;
  const endpointRows = services.flatMap((service) => [service.observation.health, service.observation.readiness].filter(Boolean).map((probe) => ({ service, probe: probe! })))
    .filter((row) => row.probe.evidence === "http_observed" || row.probe.reason)
    .sort((a, b) => (serviceObservationTime(b.service) - serviceObservationTime(a.service)));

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
    notify("Service inventory and current point-in-time observations exported");
  };

  const copyCommand = async (command: string) => {
    const copied = await copyText(command);
    notify(copied ? "Runner command copied" : "Copy failed · use manual selection");
  };

  return (
    <div className="flow-page service-management-page">
      <PageHeader
        eyebrow="Operate & Administer · Service control plane"
        title="Service Management"
        description="One inventory for microservices, applications, runners, dependencies, and point-in-time health evidence. Declarations never become runtime health by implication."
        actions={<><Button onClick={exportInventory} disabled={!inventory}><CloudDownload size={15} />Export inventory</Button><Button variant="primary" disabled={probing || !inventory} onClick={() => void probe()}><RefreshCw size={15} className={probing ? "service-spin" : ""} />{probing ? "Probing…" : "Probe configured"}</Button></>}
      />
      <Notice title="Read-only until an authorized runner control plane exists">
        Health probes use only operator-configured server-side URLs. No arbitrary browser URL input, credential forwarding, process control, or fabricated runner state.
      </Notice>
      <div className="metric-grid">
        <Metric label="Microservices" value={String(services.filter((service) => service.kind === "microservice").length)} note="Repository declarations" source="Service inventory" />
        <Metric label="Applications" value={String(services.filter((service) => service.kind === "application").length)} note="Platform, Marketing, Workspace, Docs" source="Application inventory" />
        <Metric label="Observed reachable" value={String(observedCount)} note={`${issueCount} needing attention`} source="On-demand probes" />
        <Metric label="Runner bindings" value={String(inventory?.runners.length ?? 0)} note={`${inventory?.workloads.length ?? 0} internal workloads`} source="Deployment declarations" />
      </div>
      <Tabs items={viewItems} active={view} onChange={setView} />

      {inventoryQuery.isLoading && <Panel title="Loading service inventory" state="declared"><div className="service-empty">Reading repository service declarations…</div></Panel>}
      {inventoryQuery.error && <Notice tone="denied" title="Service inventory unavailable">{inventoryQuery.error.message}</Notice>}

      {inventory && view === "Services" && (
        <Panel title="Service inventory" meta={`${filtered.length} of ${services.length} declarations`} state="declared">
          <div className="service-toolbar">
            <SearchField value={query} onChange={setQuery} placeholder="Search service, owner, contract, or package…" />
            <select aria-label="Filter by service kind" value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="all">All kinds</option><option value="microservice">Microservices</option><option value="application">Applications</option><option value="infrastructure">Infrastructure</option>
            </select>
            <select aria-label="Filter by observation state" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
              <option value="all">All evidence states</option><option value="observed">Observed reachable</option><option value="attention">Needs attention</option><option value="unprobed">Not probed</option>
            </select>
          </div>
          <DataTable
            headers={["Service", "Layer", "Runners", "Version", "Evidence", "Action"]}
            rows={filtered.map((service) => [
              <span className="primary-cell"><strong>{service.id}</strong><small>{service.packageName}</small></span>,
              <span className="service-layer">{service.layer}<small>{service.kind}</small></span>,
              <span className="service-runner-count">{service.runnerIds.length}<small>bindings</small></span>,
              <code>{service.version}</code>,
              <StatusBadge state={service.observation.state} />,
              <Button size="sm" onClick={() => setSelectedId(service.id)}>Inspect</Button>,
            ])}
            onRow={(index) => setSelectedId(filtered[index].id)}
          />
          {filtered.length === 0 && <div className="service-empty">No service declarations match these filters.</div>}
        </Panel>
      )}

      {inventory && view === "Topology" && (
        <div className="service-topology-layout">
          <aside className="service-topology-controls">
            <h2>Map controls</h2>
            <p>Runtime dependency declarations from service and application manifests.</p>
            <label><input type="checkbox" checked={showApplications} onChange={(event) => setShowApplications(event.target.checked)} /><span>Applications</span></label>
            <label><input type="checkbox" checked={showInfrastructure} onChange={(event) => setShowInfrastructure(event.target.checked)} /><span>Infrastructure</span></label>
            <div className="service-topology-legend">
              <span><i className="healthy" />Healthy</span><span><i className="reachable" />Reachable</span><span><i className="pending" />Attention</span><span><i />Not observed</span>
            </div>
            <div className="service-topology-counts"><strong>{topologyServices.length}</strong><span>visible nodes</span><strong>{topologyServices.reduce((count, service) => count + service.dependencies.filter((dependency) => topologyIds.has(dependency.serviceId)).length, 0)}</strong><span>declared links</span></div>
            {inventoryOnlyServices.length > 0 && <details>
              <summary>{inventoryOnlyServices.length} inventory entries outside the map</summary>
              <ul>{inventoryOnlyServices.map((service) => <li key={service.id}><Button size="sm" onClick={() => setSelectedId(service.id)}>{service.id}</Button></li>)}</ul>
            </details>}
          </aside>
          <section className="service-topology-canvas" aria-label="Service dependency map">
            <svg className="service-topology-links" viewBox="0 0 1080 600" preserveAspectRatio="none" aria-hidden="true">
              <defs><marker id="service-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" /></marker></defs>
              {topologyServices.flatMap((service) => service.dependencies.filter((dependency) => topologyIds.has(dependency.serviceId)).map((dependency) => {
                const [x1, y1] = positions[service.id];
                const [x2, y2] = positions[dependency.serviceId];
                const middle = (y1 + y2) / 2;
                return <path key={`${service.id}-${dependency.serviceId}`} className={`service-link service-link-${dependency.relationship}`} d={`M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`} markerEnd="url(#service-arrow)" />;
              }))}
            </svg>
            {topologyServices.map((service) => {
              const [x, y] = positions[service.id];
              return <button
                key={service.id}
                className={`service-topology-node ${selectedId === service.id ? "active" : ""}`}
                style={{ left: `${(x / 1080) * 100}%`, top: `${(y / 600) * 100}%` }}
                onClick={() => setSelectedId(service.id)}
                aria-label={`Inspect ${service.id}`}
              >
                <span className={`service-node-dot service-node-${service.observation.state}`} />
                <strong>{service.id}</strong><small>{service.layer}</small>
              </button>;
            })}
          </section>
          <aside className="service-topology-inspector">
            {selected ? <>
              <div className="service-selected-heading"><Box size={17} /><strong>{selected.id}</strong><StatusBadge state={selected.observation.state} /></div>
              <p>{selected.description}</p>
              <DefinitionList items={[["Contract", <code>{selected.contract}</code>], ["Dependencies", String(selected.dependencies.length)], ["Runners", String(selected.runnerIds.length)], ["Port", selected.port ?? "—"]]} />
              <Button className="full-width" onClick={() => setSelectedId(selected.id)}>Open service details<ExternalLink size={13} /></Button>
            </> : <div className="service-empty"><Network size={19} /><strong>Select a service node</strong><p>Inspect its contract, dependencies, runners, and current observation.</p></div>}
          </aside>
        </div>
      )}

      {inventory && view === "Runners" && <>
        <Panel title="Deployment runners" meta={`${inventory.runners.length} declared environment bindings`} state="declared">
          <DataTable headers={["Runner", "Environment", "Coverage", "Kind", "Evidence", "Action"]} rows={inventory.runners.map((runner) => [
            <span className="primary-cell"><strong>{runner.label}</strong><code>{runner.id}</code></span>,
            runner.environment,
            <span className="service-layer">{runner.serviceIds.length} services<small>{runner.coverage}</small></span>,
            <code>{runner.kind}</code>,
            runner.evidence,
            <Button size="sm" onClick={() => setSelectedRunner(runner)}>Inspect</Button>,
          ])} onRow={(index) => setSelectedRunner(inventory.runners[index])} />
        </Panel>
        <Panel title="Internal workload runners" meta={`${inventory.workloads.length} code-level jobs and execution surfaces`} state="declared">
          <DataTable headers={["Workload", "Owner", "Entry", "State", "Action"]} rows={inventory.workloads.map((runner) => [
            <span className="primary-cell"><strong>{runner.label}</strong><code>{runner.id}</code></span>,
            runner.owner,
            <code>{runner.entry}</code>,
            runner.state,
            <Button size="sm" onClick={() => setSelectedWorkload(runner)}>Inspect</Button>,
          ])} onRow={(index) => setSelectedWorkload(inventory.workloads[index])} />
        </Panel>
      </>}

      {inventory && view === "Observations" && (
        <Panel title="Point-in-time observations" meta={lastProbeAt ? `Last probe ${lastProbeAt}` : "No probe run in this session"} state={endpointRows.length ? "observed" : "unavailable"} actions={<Button size="sm" disabled={probing} onClick={() => void probe()}><RefreshCw size={13} />Probe configured</Button>}>
          {endpointRows.length === 0 ? <div className="service-empty"><Activity size={20} /><strong>No HTTP observations yet</strong><p>Run a probe to check operator-configured health and readiness endpoints. Probe history is not persisted.</p><Button variant="primary" disabled={probing} onClick={() => void probe()}>Probe configured services</Button></div> : (
            <DataTable headers={["Observed at", "Service", "Endpoint", "HTTP", "Latency", "Reported", "Evidence"]} rows={endpointRows.map(({ service, probe }) => [
              service.observation.observedAt ?? "—",
              <code>{service.id}</code>,
              <span className="service-layer">{probe.endpoint}<small>{probe.path}</small></span>,
              probe.httpStatus ?? "No response",
              probe.latencyMs === null ? "—" : `${probe.latencyMs} ms`,
              probe.reportedStatus ?? "No health declaration",
              <StatusBadge state={service.observation.state} />,
            ])} />
          )}
        </Panel>
      )}

      {view === "Cloudflare" && <CloudflarePanel />}
      {view === "AI Delegation" && <ModelDelegationPanel />}

      {selected && <ServiceDetails service={selected} services={services} runners={inventory?.runners ?? []} onClose={() => setSelectedId(null)} onSelect={setSelectedId} onProbe={(id) => void probe(id)} probing={probing} />}
      {selectedRunner && <RunnerDetails runner={selectedRunner} onClose={() => setSelectedRunner(null)} onCopy={(command) => void copyCommand(command)} />}
      {selectedWorkload && <WorkloadDetails runner={selectedWorkload} onClose={() => setSelectedWorkload(null)} />}
    </div>
  );
}

function serviceObservationTime(service: ServiceDescriptor) {
  return service.observation.observedAt ? Date.parse(service.observation.observedAt) : 0;
}
