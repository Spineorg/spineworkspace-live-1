import { useState } from "react";
import { BookOpen, ShieldCheck } from "lucide-react";
import { trpc } from "../providers/trpc";
import { Button, DataTable, DefinitionList, Metric, Notice, PageHeader, Panel, Pill, SearchField } from "./ui";

export function ArchitectureDecisionsPage() {
  const register = trpc.platform.architecture.decisions.useQuery();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const decisions = register.data?.decisions ?? [];
  const filtered = decisions.filter(decision => `${decision.id} ${decision.title} ${decision.decision} ${decision.invariants.join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  const selected = decisions.find(decision => decision.id === selectedId) ?? null;
  // Only accepted decisions are binding; proposed and superseded entries are
  // listed but must not be counted or labelled as accepted.
  const countOf = (status: string) => decisions.filter(decision => decision.status === status).length;

  return <div className="flow-page">
    <PageHeader eyebrow="Develop & Consume · Architecture authority" title="Architecture decision register" description="Accepted, proposed and superseded decisions, evidence paths, and invariants remain queryable source data rather than implicit session history. Only accepted decisions are binding." actions={<Button onClick={() => void register.refetch()}><BookOpen size={14} />Refresh register</Button>} />
    <Notice title="Declared architecture, not live deployment evidence">This register preserves decisions and their source evidence. It does not claim that a provider, deployment, payment route, or production runtime is active.</Notice>
    <div className="metric-grid">
      <Metric label="Accepted decisions" value={String(countOf("accepted"))} note={`Binding · ${countOf("proposed")} proposed · ${countOf("superseded")} superseded`} source="Architecture source" />
      <Metric label="Evidence links" value={String(decisions.reduce((total, decision) => total + decision.evidence.length, 0))} note="Repository evidence paths" source="Decision provenance" />
      <Metric label="Hard walls" value="4" note="Memory, truth, privacy, and action" source="Architecture invariants" />
      <Metric label="Public MCP tools" value="29" note="Ratified contract unchanged" source="Public protocol" />
    </div>
    <SearchField value={query} onChange={setQuery} placeholder="Filter decisions or invariants" />
    <Panel title="Decisions" meta={`${filtered.length} of ${decisions.length}`} state="declared">
      <DataTable headers={["Decision", "Date", "Status", "Implementation", "Evidence"]} rows={filtered.map(decision => [
        <button className="f-text-link" onClick={() => setSelectedId(decision.id)}>{decision.title}</button>,
        decision.date,
        <Pill>{decision.status}</Pill>,
        <Pill>{decision.implementationStatus ?? "declared"}</Pill>,
        <Button size="sm" onClick={() => setSelectedId(decision.id)}>Inspect</Button>,
      ])} />
    </Panel>
    {selected && <Panel title={selected.title} meta={`${selected.id} · ${selected.date}`} state="declared" actions={<Button size="sm" variant="ghost" onClick={() => setSelectedId(null)}>Close</Button>}>
      <p>{selected.decision}</p>
      <DefinitionList items={[["Status", <Pill>{selected.status}</Pill>], ["Implementation", <Pill>{selected.implementationStatus ?? "declared"}</Pill>], ["Evidence paths", selected.evidence.join(" · ")]]} />
      {selected.pendingEvidence?.length ? <>
        <h3>Pending evidence</h3>
        <DataTable headers={["Evidence still required"]} rows={selected.pendingEvidence.map(item => [item])} />
      </> : null}
      <h3>Invariants</h3>
      <DataTable headers={["Boundary that must not change"]} rows={selected.invariants.map(invariant => [invariant])} />
      <Notice><ShieldCheck size={15} />These boundaries remain mandatory during implementation and review.</Notice>
    </Panel>}
  </div>;
}
