// Ported from the Console's ModelDelegationPanel (apps/platform/src/flow/ModelDelegationPanel.tsx), reading through the client.
import { useMemo, useState, type FormEvent } from "react";
import { Bot, BrainCircuit, Play, RefreshCw } from "lucide-react";
import type { ModelDelegationRecord, ModelDelegationResult } from "../../../../../contracts/model-delegation";
import { runtimeProfiles, type RuntimeProfile } from "../../../../../contracts/platform";
import { useClient, useOutcome } from "../data/context";
import { useNotify } from "../notify";
import { Button, DataTable, DefinitionList, Field, Modal, Notice, PageHeader, Panel, Tabs } from "../ui";
import { EmptyState, GateNotice, Screen, formatTime } from "./shared";

const profileLabels: Record<RuntimeProfile, string> = { development: "Development", customer_zero: "Customer Zero", external: "External" };
const sections = ["Delegate a task", "Provider routes", "Run history"];

export function ModelsScreen() {
  const client = useClient();
  const notify = useNotify();
  const [profile, setProfile] = useState<RuntimeProfile>("development");
  const catalog = useOutcome((api) => api.modelCatalog(profile));
  const runs = useOutcome((api) => api.runs(30));
  const [section, setSection] = useState(sections[0]);
  const [agentId, setAgentId] = useState("evidence-review");
  const [preferredModel, setPreferredModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [contextRevision, setContextRevision] = useState(1);
  const [delegating, setDelegating] = useState(false);
  const [result, setResult] = useState<ModelDelegationResult | null>(null);
  const [selectedRun, setSelectedRun] = useState<ModelDelegationRecord | null>(null);
  const [formError, setFormError] = useState("");

  const routes = catalog.outcome?.ok ? catalog.outcome.data : null;
  const history = runs.outcome?.ok ? runs.outcome.data : [];
  const modelOptions = useMemo(() => routes?.providers.flatMap((provider) => provider.models.map((model) => ({ model, provider: provider.provider }))) ?? [], [routes]);
  const runnable = Boolean(routes?.providers.some((provider) => provider.credentialConfigured && provider.endpointConfigured));

  const changeProfile = (next: RuntimeProfile) => {
    setProfile(next);
    catalog.reload();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError("");
    if (!prompt.trim()) { setFormError("Write the task before delegating it."); return; }
    setDelegating(true);
    try {
      const response = await client.delegate({ agentId, prompt: prompt.trim(), preferredModel: preferredModel || undefined, contextRevision });
      if (!response.ok) { notify(response.gate.state === "authorization_required" ? "Delegating needs a signed-in tenant and workspace." : "The control-plane API didn't take the task."); return; }
      setResult(response.data);
      runs.reload();
      const state = response.data.state;
      notify(state === "completed" ? "The model answered, and the run was saved." : response.data.reason ?? `The run ended as ${state.replace(/_/g, " ")}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Delegation failed.");
    } finally {
      setDelegating(false);
    }
  };

  return (
    <Screen route="models" outcome={catalog.outcome}>
      <PageHeader
        title="Models"
        description="Hand a read-only task to an admitted agent on a configured model route, and read the run it leaves behind. Every answer shown came from a provider; nothing is simulated."
        actions={routes ? <>
          <label className="inline-select">Profile<select value={profile} onChange={(event) => changeProfile(event.target.value as RuntimeProfile)}>{runtimeProfiles.map((item) => <option key={item} value={item}>{profileLabels[item]}</option>)}</select></label>
          <Button disabled={catalog.reloading} onClick={catalog.reload}><RefreshCw size={15} className={catalog.reloading ? "service-spin" : ""} />Refresh routes</Button>
        </> : undefined}
      />
      {catalog.outcome && !catalog.outcome.ok && <GateNotice gate={catalog.outcome.gate} subject="model routes and runs" />}
      {routes && <>
        <Tabs items={sections} active={section} onChange={setSection} label="Model sections" />

        {section === "Delegate a task" && (
          <div className="delegation-layout">
            <Panel title="New read-only task" meta="Needs an admitted agent and a provider with both a key and an endpoint" state={runnable ? "declared" : "required"}>
              <form className="delegation-form" onSubmit={submit}>
                {formError && <Notice tone="denied" title="Not delegated">{formError}</Notice>}
                {!runnable && <Notice title="No provider is ready">No provider has both a key and an endpoint on the API. A task sent now is saved as a failed run; no model is called.</Notice>}
                <div className="form-two">
                  <Field label="Agent">
                    <select value={agentId} onChange={(event) => setAgentId(event.target.value)}>{routes.agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} ({agent.autonomy})</option>)}</select>
                  </Field>
                  <Field label="Model route">
                    <select value={preferredModel} onChange={(event) => setPreferredModel(event.target.value)}><option value="">Profile default</option>{modelOptions.map((option) => <option key={`${option.provider}-${option.model}`} value={option.model}>{option.model} ({option.provider})</option>)}</select>
                  </Field>
                </div>
                <Field label="Context revision" hint="Saved with the run"><input type="number" min={1} max={1000000} value={contextRevision} onChange={(event) => setContextRevision(Math.max(1, Number(event.target.value) || 1))} /></Field>
                <Field label="Task" hint="Read-only: the model answers, but nothing is changed"><textarea required rows={6} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Example: Review the dependency map and list which services still need an observation URL." /></Field>
                <Button variant="primary" type="submit" disabled={delegating}><Play size={15} />{delegating ? "Delegating…" : "Delegate the task"}</Button>
              </form>
            </Panel>
            <Panel title="Result" meta={result?.delegation ? result.delegation.agentName : "No task sent in this session"} state={result?.state === "completed" ? "executed" : result ? "unavailable" : "not_observed"}>
              {!result && <EmptyState icon={<BrainCircuit size={22} aria-hidden="true" />} title="No result yet">Send a task to see the provider's answer, its usage and the saved run.</EmptyState>}
              {result && <>
                {result.state === "authentication_required" && <Notice tone="warning" title="Sign-in required">{result.reason}</Notice>}
                {result.state === "unavailable" && <Notice tone="warning" title="No model route">{result.reason ?? "No live model route is available."}</Notice>}
                {result.state === "failed" && <Notice tone="denied" title="The run failed">{result.reason}</Notice>}
                {result.delegation && <>
                  <DefinitionList items={[["Run", <code>{result.delegation.id}</code>], ["State", result.delegation.state], ["Provider", result.delegation.provider ?? "None"], ["Model", result.delegation.model ?? "None"], ["Context revision", result.delegation.contextRevision], ["Simulated", "No"]]} />
                  {result.delegation.output && <pre className="delegation-output">{result.delegation.output}</pre>}
                  {result.delegation.usage !== null && <details className="delegation-usage"><summary>Provider usage</summary><pre className="json-viewer">{JSON.stringify(result.delegation.usage, null, 2)}</pre></details>}
                  <Button onClick={() => setSelectedRun(result.delegation!)}>Open the run</Button>
                </>}
              </>}
            </Panel>
          </div>
        )}

        {section === "Provider routes" && (
          <Panel title="Providers and models" meta={routes.note} state={runnable ? "declared" : "required"}>
            <Notice title="A route isn't a working model">A provider can take tasks only when the API has both its key and its endpoint. Whether a model actually works shows only in a successful run.</Notice>
            <DataTable headers={["Provider", "Key", "Endpoint", "State", "Models"]} rows={routes.providers.map((provider) => [
              <span className="primary-cell"><strong>{provider.provider}</strong><small>{provider.admitted ? "Admitted" : "Not admitted"}</small></span>,
              provider.credentialConfigured ? "Configured" : "Missing",
              provider.endpointConfigured ? "Configured" : "Missing",
              provider.state,
              <span className="delegation-model-list">{provider.models.join(", ")}</span>,
            ])} />
            <DefinitionList items={[["Profile", profileLabels[routes.profile]], ["Route", routes.route.state], ["Selected model", routes.route.selectedModel ?? "None"], ["Fallback", routes.route.fallbackModel ?? "None"], ["Reason", routes.route.reason ?? "None"]]} />
          </Panel>
        )}

        {section === "Run history" && (
          <Panel title="Saved runs" meta="Runs for this tenant and workspace" state={runs.outcome?.ok ? (history.length ? "executed" : "not_observed") : runs.outcome ? "required" : "declared"} actions={<Button size="sm" disabled={runs.reloading} onClick={runs.reload}><RefreshCw size={14} />Refresh</Button>}>
            {runs.outcome === null && <EmptyState title="Reading saved runs…" />}
            {runs.outcome && !runs.outcome.ok && <GateNotice gate={runs.outcome.gate} subject="saved runs" />}
            {runs.outcome?.ok && (history.length === 0
              ? <EmptyState icon={<Bot size={22} aria-hidden="true" />} title="No runs yet">Runs appear here after a task is delegated. Another tenant can't read them, even by ID.</EmptyState>
              : <DataTable headers={["Run", "Agent", "Provider and model", "State", "Context", "Action"]} rows={history.map((run) => [
                  <span className="primary-cell"><strong>{run.id}</strong><small>{formatTime(run.createdAt)}</small></span>,
                  run.agentName,
                  <span className="service-layer">{run.provider ?? "No provider"}<small>{run.model ?? "No model"}</small></span>,
                  run.state,
                  <code>r{run.contextRevision}</code>,
                  <Button size="sm" onClick={(event) => { event.stopPropagation(); setSelectedRun(run); }}>Open</Button>,
                ])} onRow={(index) => setSelectedRun(history[index])} rowLabel={(index) => `Open run ${history[index].id}`} />)}
          </Panel>
        )}
      </>}
      {selectedRun && <RunDetails run={selectedRun} onClose={() => setSelectedRun(null)} />}
    </Screen>
  );
}

export function RunDetails({ run, onClose }: { run: ModelDelegationRecord; onClose: () => void }) {
  return (
    <Modal title={`${run.agentName}: ${run.state}`} description={run.id} onClose={onClose} drawer>
      <DefinitionList items={[["Work", <code>{run.workId}</code>], ["Provider", run.provider ?? "None"], ["Model", run.model ?? "None"], ["Context revision", run.contextRevision], ["Reason", run.reason ?? "None"], ["Created", formatTime(run.createdAt)], ["Updated", formatTime(run.updatedAt)], ["Simulated", "No"]]} />
      {run.output && <><h3 className="delegation-section-title">Provider's answer</h3><pre className="delegation-output">{run.output}</pre></>}
      <h3 className="delegation-section-title">Trace</h3>
      <ol className="delegation-trace">{run.trace.map((trace, index) => <li key={`${trace.stage}-${index}`}><div><strong>{trace.stage}</strong><code>{trace.state}</code>{trace.detail !== undefined && <pre>{JSON.stringify(trace.detail, null, 2)}</pre>}</div></li>)}</ol>
    </Modal>
  );
}
