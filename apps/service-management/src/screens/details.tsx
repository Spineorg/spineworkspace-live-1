// Drawers ported from the Console's Service Management page (apps/platform/src/flow/ServiceManagementPage.tsx).
import { Copy, RefreshCw, ServerCog, Unplug } from "lucide-react";
import type { ControlPlaneService, DeploymentRunner, TopologyEdge, WorkloadRunner } from "@spineworkspace/service-management/inventory";
import { Button, DefinitionList, Modal, Notice } from "../ui";
import { StatusBadge } from "./shared";

export function ServiceDetails({ service, services, runners, onClose, onSelect, canProbe, onProbe, probing }: {
  service: ControlPlaneService;
  services: ControlPlaneService[];
  runners: DeploymentRunner[];
  onClose: () => void;
  onSelect: (id: string) => void;
  canProbe: boolean;
  onProbe: (id: string) => void;
  probing: boolean;
}) {
  const linkedRunners = runners.filter((runner) => service.runnerIds.includes(runner.id));
  return (
    <Modal title={service.id} description={`${service.layer} layer, ${service.kind}`} onClose={onClose} drawer>
      <div className="service-detail-heading">
        <span className="service-detail-icon" aria-hidden="true"><ServerCog size={21} /></span>
        <div><h3>{service.packageName}</h3><p>{service.description}</p></div>
        <StatusBadge state={service.observation.state} />
      </div>
      <Notice title="Read-only evidence">
        Service Management never starts, stops or restarts a runner. A declaration, or a reachable endpoint, doesn't prove the service is ready for production.
      </Notice>
      <DefinitionList items={[
        ["Owner", service.owner],
        ["Cloudflare Worker", service.workerName ? <code>{service.workerName}</code> : "Not a Worker"],
        ["Contract", <code>{service.contract}</code>],
        ["Version", <code>{service.version}</code>],
        ["Entry", <code>{service.entry}</code>],
        ["Default port", service.port ?? "Not applicable"],
        ["Declared in", <code>{service.source}</code>],
        ["Observed at", service.observation.observedAt ?? "Not probed"],
      ]} />
      <section className="service-detail-section">
        <h3>Depends on</h3>
        {service.dependencies.length === 0 && <p className="service-muted">No dependency is declared.</p>}
        <div className="service-dependency-list">
          {service.dependencies.map((dependency) => {
            const target = services.find((item) => item.id === dependency.serviceId);
            return <button type="button" key={`${dependency.serviceId}-${dependency.relationship}`} onClick={() => onSelect(dependency.serviceId)}>
              <span><strong>{dependency.serviceId}</strong><small>{dependency.relationship}: {dependency.detail}</small></span>
              {target && <StatusBadge state={target.observation.state} />}
            </button>;
          })}
        </div>
      </section>
      <section className="service-detail-section">
        <h3>Endpoints</h3>
        <div className="service-endpoint-list">
          <div><span>Health</span><code>{service.health ?? "Not exposed"}</code></div>
          <div><span>Readiness</span><code>{service.readiness ?? "Not exposed"}</code></div>
        </div>
      </section>
      <section className="service-detail-section">
        <h3>Runs on</h3>
        <div className="service-runner-tags">
          {linkedRunners.map((runner) => <span key={runner.id}>{runner.label}</span>)}
        </div>
      </section>
      {canProbe && service.observation.state !== "unsupported" && (
        <Button variant="primary" className="full-width" disabled={probing} onClick={() => onProbe(service.id)}>
          <RefreshCw size={15} className={probing ? "service-spin" : ""} />
          {probing ? "Probing…" : "Probe health and readiness"}
        </Button>
      )}
    </Modal>
  );
}

/** A Cloudflare service-binding target that no Wrangler file in this repository declares. */
export function ExternalDetails({ id, edges, onClose, onSelect }: { id: string; edges: TopologyEdge[]; onClose: () => void; onSelect: (id: string) => void }) {
  const boundBy = edges.filter((edge) => edge.to === id);
  return (
    <Modal title={id} description="Outside this repository" onClose={onClose} drawer>
      <div className="service-detail-heading">
        <span className="service-detail-icon" aria-hidden="true"><Unplug size={21} /></span>
        <div><h3>Service binding target</h3><p>A Worker in this repository binds to it, but no Wrangler file here declares it. Its code, owner and health can't be read from this repository.</p></div>
      </div>
      <section className="service-detail-section">
        <h3>Bound by</h3>
        <div className="service-dependency-list">
          {boundBy.map((edge) => <button type="button" key={edge.from} onClick={() => onSelect(edge.from)}><span><strong>{edge.from}</strong><small>Cloudflare service binding ({edge.relationship})</small></span></button>)}
        </div>
      </section>
    </Modal>
  );
}

export function RunnerDetails({ runner, onClose, onCopy }: { runner: DeploymentRunner; onClose: () => void; onCopy: (command: string) => void }) {
  return (
    <Modal title={runner.label} description={`${runner.environment}, ${runner.kind.replace(/_/g, " ")}`} onClose={onClose} drawer>
      <Notice title="Declared runner">
        Whether this runner is up isn't inferred from its declaration. Process and health state need their own observation.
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
        <h3>Services it covers</h3>
        <div className="service-runner-tags">{runner.serviceIds.map((id) => <span key={id}>{id}</span>)}</div>
      </section>
      {runner.command && <><pre className="service-command"><code>{runner.command}</code></pre><Button className="full-width" onClick={() => onCopy(runner.command!)}><Copy size={15} />Copy command</Button></>}
    </Modal>
  );
}

export function WorkloadDetails({ runner, onClose }: { runner: WorkloadRunner; onClose: () => void }) {
  return (
    <Modal title={runner.label} description={runner.owner} onClose={onClose} drawer>
      <Notice title={runner.state === "simulated" ? "Simulated workload" : "Declared workload"}>{runner.note}</Notice>
      <DefinitionList items={[["Entry", <code>{runner.entry}</code>], ["State", runner.state], ["Evidence", <code>{runner.evidence}</code>]]} />
    </Modal>
  );
}
