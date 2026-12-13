import { useMemo, useState } from "react";
import { useOutcome } from "../data/context";
import { loadMap } from "../data/map";
import { useObservations, withObservations } from "../data/observations";
import { Button, DataTable, PageHeader, Panel } from "../ui";
import { ExternalDetails, ServiceDetails } from "./details";
import { GateNotice, Screen, probeLabels, probeTone } from "./shared";
import { NODE_HEIGHT, bandLabels, layoutTopology } from "./topology-layout";

const relationships = ["runtime", "identity", "context", "persistence"] as const;
const relationshipLabels: Record<(typeof relationships)[number], string> = { runtime: "Runtime", identity: "Identity", context: "Context", persistence: "Persistence" };

export function TopologyScreen() {
  const { outcome } = useOutcome(loadMap);
  const { observations, canProbe, probe, probing } = useObservations();
  const [showApplications, setShowApplications] = useState(true);
  const [showInfrastructure, setShowInfrastructure] = useState(true);
  const [showExternal, setShowExternal] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const data = outcome?.ok ? outcome.data : null;
  const services = useMemo(() => withObservations(data?.inventory.services ?? [], observations), [data, observations]);
  const layout = useMemo(() => {
    if (!data) return null;
    const visible = data.topology.nodes.filter((node) =>
      node.kind === "external" ? showExternal : node.kind === "application" ? showApplications : node.kind === "infrastructure" ? showInfrastructure : true);
    const ids = new Set(visible.map((node) => node.id));
    return layoutTopology(visible, data.topology.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)));
  }, [data, showApplications, showInfrastructure, showExternal]);
  const stateOf = (id: string) => services.find((service) => service.id === id)?.observation.state ?? null;
  const detailsService = detailsId ? services.find((service) => service.id === detailsId) ?? null : null;
  const detailsExternal = detailsId && !detailsService && data?.topology.nodes.some((node) => node.id === detailsId) ? detailsId : null;
  const selectedNode = selectedId ? layout?.nodes.find((node) => node.id === selectedId) ?? null : null;
  const dependsOn = selectedNode ? unique(layout!.edges.filter((edge) => edge.from === selectedNode.id).map((edge) => edge.to)) : [];
  const usedBy = selectedNode ? unique(layout!.edges.filter((edge) => edge.to === selectedNode.id).map((edge) => edge.from)) : [];
  const touches = (edge: { from: string; to: string }) => selectedId !== null && (edge.from === selectedId || edge.to === selectedId);

  return (
    <Screen route="topology" outcome={outcome}>
      <PageHeader
        title="Topology"
        description="What depends on what: dependencies declared in service manifests, and the service bindings in each Worker's Wrangler file. Select a service to trace its connections."
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="the dependency map" />}
      {data && layout && <>
        <div className="topology-controls">
          <fieldset>
            <legend>Show</legend>
            <label><input type="checkbox" checked={showApplications} onChange={(event) => setShowApplications(event.target.checked)} />Applications</label>
            <label><input type="checkbox" checked={showInfrastructure} onChange={(event) => setShowInfrastructure(event.target.checked)} />Infrastructure</label>
            <label><input type="checkbox" checked={showExternal} onChange={(event) => setShowExternal(event.target.checked)} />Outside this repository</label>
          </fieldset>
          <ul className="topology-legend" aria-label="Legend">
            {relationships.map((relationship) => <li key={relationship}><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className={`edge edge-${relationship}`} /></svg>{relationshipLabels[relationship]}</li>)}
            <li><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="edge edge-legend" /></svg>Declared dependency</li>
            <li><svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" className="edge edge-legend edge-service_binding" /></svg>Service binding</li>
          </ul>
        </div>
        <div className="topology-inspector" aria-live="polite">
          {selectedNode ? <>
            <p><strong>{selectedNode.id}</strong> {selectedNode.kind === "external" ? "is outside this repository" : `is in the ${selectedNode.band} layer`}. {describe("Depends on", dependsOn)} {describe("Used by", usedBy)}</p>
            <div className="button-row">
              <Button size="sm" onClick={() => setDetailsId(selectedNode.id)}>Open details</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedId(null)}>Clear selection</Button>
            </div>
          </> : <p>Select a service on the map to highlight what it depends on and what uses it.</p>}
        </div>
        <section className="topology-scroll" aria-label="Dependency map">
          <div className="topology-canvas" style={{ width: layout.width, height: layout.height }}>
            {layout.bands.map((band) => <span key={band.band} className="topology-band" style={{ top: band.y }}>{bandLabels[band.band]}</span>)}
            <svg className="topology-edges" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
              <defs>
                {relationships.map((relationship) => <marker key={relationship} id={`arrow-${relationship}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" className={`arrow arrow-${relationship}`} /></marker>)}
              </defs>
              {layout.edges.map((edge) => (
                <path
                  key={`${edge.from}->${edge.to}-${edge.relationship}-${edge.source}`}
                  data-edge={`${edge.from}->${edge.to}`}
                  d={edge.d}
                  className={`edge edge-${edge.relationship} edge-${edge.source} ${selectedId ? (touches(edge) ? "edge-active" : "edge-dim") : ""}`}
                  markerEnd={`url(#arrow-${edge.relationship})`}
                />
              ))}
            </svg>
            {layout.nodes.map((node) => {
              const state = stateOf(node.id);
              return (
                <button
                  type="button"
                  key={node.id}
                  data-node={node.id}
                  className={`topology-node ${node.kind === "external" ? "topology-node-external" : ""} ${selectedId === node.id ? "active" : ""}`}
                  style={{ left: node.x, top: node.y, width: node.width, height: NODE_HEIGHT }}
                  aria-pressed={selectedId === node.id}
                  onClick={() => setSelectedId(selectedId === node.id ? null : node.id)}
                  aria-label={`${node.id}${state ? `, ${probeLabels[state]}` : ", outside this repository"}`}
                  title={node.workerName && node.workerName !== node.id ? `${node.id} (${node.workerName})` : node.id}
                >
                  <span className={`node-dot node-dot-${state ? probeTone(state) : "external"}`} aria-hidden="true" />
                  <strong>{node.kind === "external" ? node.id.replace(/^spineworkspace-/, "") : node.id}</strong>
                  <small>{node.kind === "external" ? "External Worker" : node.workerName ? "Cloudflare Worker" : node.kind}</small>
                </button>
              );
            })}
          </div>
        </section>
        <Panel title="Connections" meta={`${layout.edges.length} shown of ${data.topology.edges.length}`} state="declared">
          <details className="connections">
            <summary>Show every connection on the map as a table</summary>
            <DataTable
              headers={["From", "To", "Relationship", "Declared by"]}
              rows={layout.edges.map((edge) => [<code>{edge.from}</code>, <code>{edge.to}</code>, relationshipLabels[edge.relationship], edge.source === "service_binding" ? "Wrangler service binding" : "Service manifest"])}
              onRow={(index) => setDetailsId(layout.edges[index].from)}
              rowLabel={(index) => `Inspect ${layout.edges[index].from}`}
            />
          </details>
        </Panel>
      </>}
      {detailsService && data && <ServiceDetails service={detailsService} services={services} runners={data.inventory.runners} onClose={() => setDetailsId(null)} onSelect={setDetailsId} canProbe={canProbe} onProbe={(id) => void probe(id)} probing={probing} />}
      {detailsExternal && data && <ExternalDetails id={detailsExternal} edges={data.topology.edges} onClose={() => setDetailsId(null)} onSelect={setDetailsId} />}
    </Screen>
  );
}

function unique(ids: string[]): string[] {
  return [...new Set(ids)];
}

function describe(label: string, ids: string[]): string {
  return ids.length ? `${label}: ${ids.join(", ")}.` : `${label}: nothing shown.`;
}
