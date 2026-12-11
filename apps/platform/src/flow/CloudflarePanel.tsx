import { useMemo, useState, type FormEvent } from "react";
import { Cloud, CloudCog, Play, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import { trpc } from "../providers/trpc";
import type { CloudflareActionPlanResult, CloudflareConnectionState, CloudflareResourceKind } from "../../../../contracts/cloudflare";
import { useFlow } from "./context";
import { Button, DataTable, DefinitionList, Field, Metric, Modal, Notice, PageHeader, Panel } from "./ui";

const kindOrder: CloudflareResourceKind[] = [
  "workers", "pages", "observability", "workers-for-platforms", "containers", "durable-objects", "workflows", "browser-rendering", "vpc", "email-service", "workers-plans", "flagship",
  "models", "workers-ai", "ai-gateway", "mcp-portals", "vectorize", "ai-search", "agents",
  "r2", "hyperdrive", "kv", "d1", "artifacts", "analytics-engine", "basin-catalog", "basin-pipelines", "k2-streams", "secrets-store",
  "images", "stream-videos", "stream-live-inputs", "stream-analytics", "stream-plans", "realtime-kit", "turn-server", "serverless-sfu", "moq-relay", "queues", "zones",
];

const connectionLabels: Record<CloudflareConnectionState, string> = {
  not_configured: "Not configured",
  verified: "Verified",
  authentication_failed: "Authentication failed",
  authorization_required: "Principal required",
  permission_denied: "Permission denied",
  rate_limited: "Rate limited",
  unavailable: "Partial / unavailable",
};

function ConnectionBadge({ state }: { state: CloudflareConnectionState }) {
  const tone = state === "verified" ? "healthy" : ["authentication_failed", "permission_denied", "unavailable"].includes(state) ? "denied" : ["rate_limited", "authorization_required"].includes(state) ? "pending" : "empty";
  return <span className={`service-status service-status-${tone}`}><i />{connectionLabels[state]}</span>;
}

export function CloudflarePanel() {
  const { notify } = useFlow();
  const inventoryQuery = trpc.platform.cloudflare.inventory.useQuery();
  const planMutation = trpc.platform.cloudflare.plan.useMutation();
  const executeMutation = trpc.platform.cloudflare.execute.useMutation();
  const [kind, setKind] = useState<CloudflareResourceKind>("workers");
  const [scriptName, setScriptName] = useState("");
  const [enabled, setEnabled] = useState("true");
  const [projectName, setProjectName] = useState("");
  const [deploymentId, setDeploymentId] = useState("");
  const [pagesOperation, setPagesOperation] = useState<"cloudflare.pages.deployment.retry" | "cloudflare.pages.deployment.rollback">("cloudflare.pages.deployment.retry");
  const [plan, setPlan] = useState<CloudflareActionPlanResult | null>(null);
  const [auditReason, setAuditReason] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);

  const inventory = inventoryQuery.data;
  const selectedGroup = inventory?.groups.find(group => group.kind === kind);
  const resources = useMemo(() => selectedGroup?.resources ?? [], [selectedGroup]);

  const submitWorker = async (event: FormEvent) => {
    event.preventDefault();
    setReceipt(null);
    try {
      const result = await planMutation.mutateAsync({ operation: "cloudflare.worker.subdomain.set", scriptName: scriptName.trim(), enabled: enabled === "true" });
      if (result.state === "authorization_required") {
        notify(result.reason ?? "An authorized tenant/workspace principal is required");
        return;
      }
      setPlan(result as CloudflareActionPlanResult);
      setAuditReason("");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Worker action planning failed");
    }
  };

  const submitPages = async (event: FormEvent) => {
    event.preventDefault();
    setReceipt(null);
    try {
      const result = await planMutation.mutateAsync({ operation: pagesOperation, projectName: projectName.trim(), deploymentId: deploymentId.trim() });
      if (result.state === "authorization_required") {
        notify(result.reason ?? "An authorized tenant/workspace principal is required");
        return;
      }
      setPlan(result as CloudflareActionPlanResult);
      setAuditReason("");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Pages action planning failed");
    }
  };

  const execute = async () => {
    if (!plan?.plan || !auditReason.trim()) return;
    try {
      const result = await executeMutation.mutateAsync({ planHash: plan.plan.planHash, auditReason: auditReason.trim() });
      if (result.state === "authorization_required") {
        notify(result.reason ?? "An authorized tenant/workspace principal is required");
        return;
      }
      setReceipt(JSON.stringify(result, null, 2));
      setPlan(null);
      notify(result.state === "reconciled" ? "Cloudflare action executed and independently reconciled" : `Cloudflare action ended in ${result.state}`);
      void inventoryQuery.refetch();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Cloudflare action failed");
    }
  };

  const planOperation = plan?.plan?.operation;
  const actionExamples: Record<string, string> = {
    "cloudflare.worker.subdomain.set": "Enable or disable a Worker on its workers.dev subdomain.",
    "cloudflare.pages.deployment.retry": "Retry an existing Pages deployment.",
    "cloudflare.pages.deployment.rollback": "Roll back to the selected Pages deployment.",
  };

  return (
    <div className="cloudflare-panel">
      <PageHeader
        eyebrow="Cloudflare operations"
        title="Cloudflare control plane"
        description="Inspect Workers, Pages, data, delivery, and zone resources through the official API. Mutations remain narrowly scoped and governed."
        actions={<Button disabled={inventoryQuery.isFetching} onClick={() => void inventoryQuery.refetch()}><RefreshCw size={14} className={inventoryQuery.isFetching ? "service-spin" : ""} />{inventoryQuery.isFetching ? "Refreshing…" : "Refresh inventory"}</Button>}
      />
      {inventory && <>
        <div className="metric-grid">
          <Metric label="Connection" value={connectionLabels[inventory.state]} note={inventory.connection.accountConfigured ? "Account configured" : "Account ID missing"} source="Token verification" />
          <Metric label="Control mode" value={inventory.connection.controlEnabled ? "Opted in" : "Read-only"} note="Control opt-in" source="Mutation policy" />
          <Metric label="Resource groups" value={String(inventory.groups.filter(group => group.state === "observed").length)} note={`${kindOrder.length} declared groups`} source="Official API inventory" />
          <Metric label="Governed plans" value={String(inventory.planCount)} note="Cloudflare-specific proposals" source="Execution persistence" />
        </div>
        {inventory.state !== "verified" && !inventory.groups.length && (
          <Panel title="Cloudflare connection" state={inventory.state === "authentication_failed" ? "unavailable" : "required"}>
            <div className="service-empty"><Cloud size={22} /><strong>{connectionLabels[inventory.state]}</strong><p>{inventory.note}</p>{inventory.connection.retryAfter && <code>Retry after {inventory.connection.retryAfter}s</code>}</div>
          </Panel>
        )}
        {inventory.state === "authorization_required" && <Notice tone="warning" title="Authorized principal required">The Cloudflare token can be valid while the current user is not authorized to inspect tenant resources. Configure One Auth before inventory or actions.</Notice>}
        {inventory.state === "authentication_failed" && <Notice tone="denied" title="Replace the Cloudflare API token">The current token was rejected by Cloudflare. Rotate it, then grant only the required account read permissions and the narrow Workers/Pages mutation permissions.</Notice>}
        {inventory.state === "not_configured" && <Notice title="Cloudflare is not configured">Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID through the server secret channel. Never place credentials in the browser or service URLs.</Notice>}
        {inventory.groups.length > 0 && <>
          <Panel title="Observed Cloudflare resources" meta={inventory.note} state={inventory.groups.some(group => group.state !== "observed") ? "unavailable" : "observed"}>
            <div className="cloudflare-resource-select"><label>Resource group<select aria-label="Cloudflare resource group" value={kind} onChange={event => setKind(event.target.value as CloudflareResourceKind)}>{kindOrder.map(item => <option key={item} value={item}>{inventory.groups.find(group => group.kind === item)?.label ?? item}</option>)}</select></label></div>
            {selectedGroup && <>
              <div className="cloudflare-group-summary"><strong>{selectedGroup.label}</strong><ConnectionBadge state={selectedGroup.state === "observed" ? "verified" : selectedGroup.state === "permission_denied" ? "permission_denied" : selectedGroup.state === "rate_limited" ? "rate_limited" : "unavailable"} /><span>{selectedGroup.count ?? "Unknown"} resources{selectedGroup.truncated ? " · first 10 pages" : ""}</span></div>
              {selectedGroup.reason && <Notice tone="warning" title="Resource group unavailable">{selectedGroup.reason}. Other groups remain independent.</Notice>}
              <DataTable headers={["Resource", "State", "Summary"]} rows={resources.map(resource => [<span className="primary-cell"><strong>{resource.name}</strong><code>{resource.id}</code></span>, resource.state, resource.summary])} />
              {!resources.length && <div className="service-empty">No resources were returned for this group.</div>}
            </>}
          </Panel>
          <Panel title="Governed Cloudflare actions" meta="Valid token + authorized principal + frozen plan + approval + independent readback" state={inventory.connection.controlEnabled ? "required" : "unavailable"}>
            {!inventory.connection.controlEnabled ? <Notice title="Read-only control mode">Set CLOUDFLARE_CONTROL_ENABLED=1 only after the token and One Auth are configured. No mutation control is shown as available before that opt-in.</Notice> : (
              <div className="cloudflare-action-grid">
                <form className="cloudflare-action-form" onSubmit={submitWorker}>
                  <div className="cloudflare-action-heading"><CloudCog size={17} /><div><h3>Workers subdomain setting</h3><p>Enable or disable one Worker on workers.dev. No script content is changed.</p></div></div>
                  <Field label="Worker script name"><input required value={scriptName} onChange={event => setScriptName(event.target.value)} placeholder="spine-platform" /></Field>
                  <Field label="workers.dev enabled"><select value={enabled} onChange={event => setEnabled(event.target.value)}><option value="true">Enabled</option><option value="false">Disabled</option></select></Field>
                  <Button variant="primary" type="submit" disabled={planMutation.isPending}><Play size={13} />Freeze Worker proposal</Button>
                </form>
                <form className="cloudflare-action-form" onSubmit={submitPages}>
                  <div className="cloudflare-action-heading"><RotateCcw size={17} /><div><h3>Pages deployment action</h3><p>Retry or roll back an existing deployment by its exact identifier.</p></div></div>
                  <Field label="Pages project"><input required value={projectName} onChange={event => setProjectName(event.target.value)} placeholder="spineworkspace" /></Field>
                  <Field label="Deployment ID"><input required value={deploymentId} onChange={event => setDeploymentId(event.target.value)} placeholder="deployment_uuid" /></Field>
                  <Field label="Operation"><select value={pagesOperation} onChange={event => setPagesOperation(event.target.value as typeof pagesOperation)}><option value="cloudflare.pages.deployment.retry">Retry deployment</option><option value="cloudflare.pages.deployment.rollback">Rollback deployment</option></select></Field>
                  <Button variant="primary" type="submit" disabled={planMutation.isPending}><Play size={13} />Freeze Pages proposal</Button>
                </form>
              </div>
            )}
          </Panel>
        </>}
      </>}
      {inventoryQuery.isLoading && <Panel title="Verifying Cloudflare" state="declared"><div className="service-empty">Verifying token and authorized tenant scope before reading resources…</div></Panel>}
      {inventoryQuery.error && <Notice tone="denied" title="Cloudflare inventory failed">{inventoryQuery.error.message}</Notice>}
      {receipt && <Panel title="Latest Cloudflare receipt" state="observed"><pre className="json-viewer">{receipt}</pre></Panel>}
      {plan?.plan && <Modal title="Approve Cloudflare action" description={planOperation ? actionExamples[planOperation] : "Review the exact frozen action plan."} onClose={() => setPlan(null)} footer={<><Button onClick={() => setPlan(null)}>Cancel</Button><Button variant="primary" disabled={!auditReason.trim() || executeMutation.isPending} onClick={() => void execute()}><ShieldCheck size={14} />{executeMutation.isPending ? "Executing…" : "Approve & execute"}</Button></>}>
        <DefinitionList items={[["Operation", <code>{plan.plan.operation}</code>], ["planHash", <code>{plan.plan.planHash}</code>], ["Expected state", <code>{JSON.stringify(plan.plan.expectedState)}</code>], ["Binding", <code>{plan.plan.bindingId}</code>]]} />
        <Notice title="Approval binds this exact plan">Executing calls Cloudflare through the direct adapter. Independent readback must match before the receipt becomes reconciled.</Notice>
        <Field label="Mandatory audit reason" hint="Recorded with the approved plan"><textarea rows={3} value={auditReason} onChange={event => setAuditReason(event.target.value)} placeholder="Why is this exact Cloudflare change approved?" /></Field>
      </Modal>}
    </div>
  );
}
