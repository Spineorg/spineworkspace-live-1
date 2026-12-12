import { useMemo, useState, type FormEvent } from "react";
import { Bot, BrainCircuit, Play, RefreshCw } from "lucide-react";
import { trpc } from "../providers/trpc";
import type { ModelDelegationRecord, ModelDelegationResult } from "../../../../contracts/model-delegation";
import { useFlow } from "./context";
import { Button, DataTable, DefinitionList, Field, Modal, Notice, PageHeader, Panel, Tabs } from "./ui";

export function ModelDelegationPanel() {
  const { profile, notify } = useFlow();
  const catalogQuery = trpc.platform.modelDelegation.catalog.useQuery({ profile });
  const runsQuery = trpc.platform.modelDelegation.list.useQuery({ limit: 30 });
  const delegateMutation = trpc.platform.modelDelegation.delegate.useMutation();
  const [section, setSection] = useState("Delegate task");
  const [agentId, setAgentId] = useState("evidence-review");
  const [preferredModel, setPreferredModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [contextRevision, setContextRevision] = useState(1);
  const [result, setResult] = useState<ModelDelegationResult | null>(null);
  const [selectedRun, setSelectedRun] = useState<ModelDelegationRecord | null>(null);
  const [formError, setFormError] = useState("");

  const catalog = catalogQuery.data;
  const modelOptions = useMemo(() => catalog?.providers.flatMap(provider => provider.models.map(model => ({ model, provider: provider.provider }))) ?? [], [catalog?.providers]);
  const hasRunnableProvider = Boolean(catalog?.providers.some(provider => provider.credentialConfigured && provider.endpointConfigured));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError("");
    if (!prompt.trim()) {
      setFormError("A delegation prompt is required.");
      return;
    }
    if (!hasRunnableProvider) {
      setFormError("No provider has both a credential and an endpoint configured. No request was sent.");
      return;
    }
    try {
      const response = await delegateMutation.mutateAsync({ agentId, prompt: prompt.trim(), preferredModel: preferredModel || undefined, contextRevision });
      setResult(response as ModelDelegationResult);
      await runsQuery.refetch();
      if (response.state === "completed") notify("Delegation completed and run evidence persisted");
      else if (response.state === "unavailable") notify(response.reason ?? "Delegation is unavailable");
      else if (response.state === "authentication_required") notify(response.reason ?? "An authorized principal is required");
      else notify(response.reason ?? "Delegation failed");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Delegation failed");
    }
  };

  return (
    <div className="model-delegation-panel">
      <PageHeader
        eyebrow="models.dev · AI delegation"
        title="Delegate work to other AIs"
        description="Select an admitted agent and model route, delegate a read-only task, and inspect the persisted run and provider response. No simulated answer is presented as live inference."
        actions={<Button disabled={catalogQuery.isFetching} onClick={() => void catalogQuery.refetch()}><RefreshCw size={14} />Refresh routes</Button>}
      />
      <Tabs items={["Delegate task", "Provider routes", "Run history"]} active={section} onChange={setSection} />

      {section === "Delegate task" && <>
        <div className="delegation-layout">
          <Panel title="New read-only delegation" meta="Authorized principal + admitted agent + configured provider route" state={hasRunnableProvider ? "declared" : "required"}>
            <form className="delegation-form" onSubmit={submit}>
              {formError && <Notice tone="denied" title="Delegation not sent">{formError}</Notice>}
              {!hasRunnableProvider && catalog && <Notice title="No runnable provider route">Configure at least one provider credential and its OpenAI-compatible endpoint. Delegation remains unavailable and no credentials are transmitted.</Notice>}
              <div className="form-two">
                <Field label="Agent capability">
                  <select value={agentId} onChange={event => setAgentId(event.target.value)}>{catalog?.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name} · {agent.autonomy}</option>)}</select>
                </Field>
                <Field label="Model route">
                  <select value={preferredModel} onChange={event => setPreferredModel(event.target.value)}><option value="">Profile default / fallback</option>{modelOptions.map(option => <option key={`${option.provider}-${option.model}`} value={option.model}>{option.model} · {option.provider}</option>)}</select>
                </Field>
              </div>
              <Field label="Context revision" hint="Bound to the persisted run; it is not inferred from the browser"><input type="number" min={1} max={1000000} value={contextRevision} onChange={event => setContextRevision(Math.max(1, Number(event.target.value) || 1))} /></Field>
              <Field label="Task prompt" hint="Read-only inference only; no provider action or canonical write"><textarea required rows={6} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="Example: Review the current service dependency map and identify which observations are missing before a production claim." /></Field>
              <Button variant="primary" type="submit" disabled={delegateMutation.isPending || !hasRunnableProvider}><Play size={14} />{delegateMutation.isPending ? "Delegating…" : "Delegate read-only task"}</Button>
            </form>
          </Panel>
          <Panel title="Delegation result" meta={result?.delegation ? `${result.delegation.agentName} · ${result.delegation.id}` : "No task submitted in this session"} state={result?.state === "completed" ? "observed" : result ? "unavailable" : "declared"}>
            {!result && <div className="service-empty"><BrainCircuit size={22} /><strong>No delegation result yet</strong><p>Submit a task to see the actual provider response, usage, and run evidence.</p></div>}
            {result && <>
              {result.state === "authentication_required" && <Notice tone="warning" title="Authorized principal required">{result.reason}</Notice>}
              {result.state === "unavailable" && <Notice tone="warning" title="Delegation unavailable">{result.reason ?? "No live model route is available."}</Notice>}
              {result.state === "failed" && <Notice tone="denied" title="Delegation failed">{result.reason}</Notice>}
              {result.delegation && <>
                <DefinitionList items={[["Run", <code>{result.delegation.id}</code>], ["State", result.delegation.state], ["Provider", result.delegation.provider ?? "Not selected"], ["Model", result.delegation.model ?? "Not selected"], ["Context revision", result.delegation.contextRevision], ["Simulated", "false"]]} />
                {result.delegation.output && <pre className="delegation-output">{result.delegation.output}</pre>}
                {result.delegation.usage !== null && <details className="delegation-usage"><summary>Provider usage</summary><pre className="json-viewer">{JSON.stringify(result.delegation.usage, null, 2)}</pre></details>}
                <Button onClick={() => setSelectedRun(result.delegation!)}>Inspect run evidence</Button>
              </>}
            </>}
          </Panel>
        </div>
      </>}

      {section === "Provider routes" && <Panel title="Admitted providers and models" meta={catalog?.note ?? "Loading model catalog"} state={hasRunnableProvider ? "declared" : "required"}>
        {catalog && <>
          <Notice title="Declared route is not observed inference">A provider becomes runnable only when both credential and endpoint are configured. Actual model availability is proven only by a successful provider response.</Notice>
          <DataTable headers={["Provider", "Credential", "Endpoint", "State", "Models"]} rows={catalog.providers.map(provider => [
            <span className="primary-cell"><strong>{provider.provider}</strong><small>Admitted</small></span>,
            provider.credentialConfigured ? "Configured" : "Missing",
            provider.endpointConfigured ? "Configured" : "Missing",
            provider.state,
            <span className="delegation-model-list">{provider.models.join(" · ")}</span>,
          ])} />
          <DefinitionList items={[["Profile", catalog.profile], ["Route state", catalog.route.state], ["Selected model", catalog.route.selectedModel ?? "None"], ["Fallback", catalog.route.fallbackModel ?? "None"], ["Reason", catalog.route.reason ?? "Route declared"]]} />
        </>}
      </Panel>}

      {section === "Run history" && <Panel title="Persisted model delegations" meta="Tenant/workspace-scoped agent_runs readback" state={runsQuery.data?.length ? "observed" : "declared"} actions={<Button size="sm" onClick={() => void runsQuery.refetch()}><RefreshCw size={13} />Refresh runs</Button>}>
        {!runsQuery.data?.length ? <div className="service-empty"><Bot size={20} /><strong>No accessible runs</strong><p>Runs appear after an authorized delegation. Another tenant cannot read them by ID.</p></div> : (
          <DataTable headers={["Run", "Agent", "Provider / model", "State", "Context", "Action"]} rows={runsQuery.data.map(run => [
            <span className="primary-cell"><strong>{run.id}</strong><small>{run.createdAt}</small></span>,
            run.agentName,
            <span className="service-layer">{run.provider ?? "Not selected"}<small>{run.model ?? "No route"}</small></span>,
            run.state,
            <code>r{run.contextRevision}</code>,
            <Button size="sm" onClick={() => setSelectedRun(run)}>Inspect</Button>,
          ])} onRow={index => setSelectedRun(runsQuery.data[index])} />
        )}
      </Panel>}

      {selectedRun && <Modal title={`${selectedRun.agentName} · ${selectedRun.state}`} description={selectedRun.id} onClose={() => setSelectedRun(null)} drawer>
        <DefinitionList items={[["Work", <code>{selectedRun.workId}</code>], ["Provider", selectedRun.provider ?? "Not selected"], ["Model", selectedRun.model ?? "Not selected"], ["Context revision", selectedRun.contextRevision], ["Reason", selectedRun.reason ?? "None"], ["Created", selectedRun.createdAt], ["Updated", selectedRun.updatedAt], ["Simulated", "false"]]} />
        {selectedRun.output && <><h3 className="delegation-section-title">Provider response</h3><pre className="delegation-output">{selectedRun.output}</pre></>}
        <h3 className="delegation-section-title">Trace</h3>
        <div className="delegation-trace">{selectedRun.trace.map((trace, index) => <div key={`${trace.stage}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><div><strong>{trace.stage}</strong><code>{trace.state}</code>{trace.detail !== undefined && <pre>{JSON.stringify(trace.detail, null, 2)}</pre>}</div></div>)}</div>
      </Modal>}
    </div>
  );
}
