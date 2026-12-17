// Ported from the Console's CloudflarePanel (apps/platform/src/flow/CloudflarePanel.tsx), reading through the client.
import { useMemo, useState, type FormEvent } from "react";
import { Cloud, CloudCog, Play, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import type { CloudflareActionInput, CloudflareActionPlanResult, CloudflareConnectionState, CloudflareResourceKind } from "../../../../../contracts/cloudflare";
import { useClient, useOutcome } from "../data/context";
import { useNotify } from "../notify";
import { Button, DataTable, DefinitionList, Field, Modal, Notice, PageHeader, Panel } from "../ui";
import { EmptyState, GateNotice, Screen, formatTime } from "./shared";

const kindOrder: CloudflareResourceKind[] = [
  "workers", "pages", "observability", "workers-for-platforms", "containers", "durable-objects", "workflows", "browser-rendering", "vpc", "email-service", "workers-plans", "flagship",
  "models", "workers-ai", "ai-gateway", "mcp-portals", "vectorize", "ai-search", "agents",
  "r2", "hyperdrive", "kv", "d1", "artifacts", "analytics-engine", "basin-catalog", "basin-pipelines", "k2-streams", "secrets-store",
  "images", "stream-videos", "stream-live-inputs", "stream-analytics", "stream-plans", "realtime-kit", "turn-server", "serverless-sfu", "moq-relay", "queues", "zones",
];

const connectionLabels: Record<CloudflareConnectionState, string> = {
  not_configured: "Not configured",
  verified: "Verified",
  authentication_failed: "Token rejected",
  authorization_required: "Sign-in required",
  permission_denied: "Permission denied",
  rate_limited: "Rate limited",
  unavailable: "Partly unavailable",
};

const actionDescriptions: Record<CloudflareActionInput["operation"], string> = {
  "cloudflare.worker.subdomain.set": "Turns one Worker's workers.dev address on or off.",
  "cloudflare.pages.deployment.retry": "Retries an existing Pages deployment.",
  "cloudflare.pages.deployment.rollback": "Rolls a Pages project back to the chosen deployment.",
};

function ConnectionBadge({ state }: { state: CloudflareConnectionState }) {
  const tone = state === "verified" ? "healthy" : ["authentication_failed", "permission_denied", "unavailable"].includes(state) ? "denied" : ["rate_limited", "authorization_required"].includes(state) ? "pending" : "empty";
  return <span className={`service-status service-status-${tone}`}><i aria-hidden="true" />{connectionLabels[state]}</span>;
}

export function CloudflareScreen() {
  const client = useClient();
  const notify = useNotify();
  const { outcome, reload, reloading } = useOutcome((api) => api.cloudflareInventory());
  const [kind, setKind] = useState<CloudflareResourceKind>("workers");
  const [scriptName, setScriptName] = useState("");
  const [enabled, setEnabled] = useState("true");
  const [projectName, setProjectName] = useState("");
  const [deploymentId, setDeploymentId] = useState("");
  const [pagesOperation, setPagesOperation] = useState<"cloudflare.pages.deployment.retry" | "cloudflare.pages.deployment.rollback">("cloudflare.pages.deployment.retry");
  const [planning, setPlanning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [plan, setPlan] = useState<CloudflareActionPlanResult | null>(null);
  const [auditReason, setAuditReason] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);

  const inventory = outcome?.ok ? outcome.data : null;
  const selectedGroup = inventory?.groups.find((group) => group.kind === kind);
  const resources = useMemo(() => selectedGroup?.resources ?? [], [selectedGroup]);

  const freeze = async (input: CloudflareActionInput) => {
    setReceipt(null);
    setPlanning(true);
    try {
      const result = await client.planCloudflare(input);
      if (!result.ok) { notify(result.gate.state === "authorization_required" ? "Planning needs a signed-in tenant and workspace." : "The control-plane API didn't plan the action."); return; }
      if (result.data.state === "no_change_required" || !result.data.plan) { notify("Cloudflare already matches this request, so nothing was planned."); return; }
      setPlan(result.data);
      setAuditReason("");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Planning failed.");
    } finally {
      setPlanning(false);
    }
  };

  const submitWorker = (event: FormEvent) => {
    event.preventDefault();
    void freeze({ operation: "cloudflare.worker.subdomain.set", scriptName: scriptName.trim(), enabled: enabled === "true" });
  };
  const submitPages = (event: FormEvent) => {
    event.preventDefault();
    void freeze({ operation: pagesOperation, projectName: projectName.trim(), deploymentId: deploymentId.trim() });
  };

  const execute = async () => {
    if (!plan?.plan || !auditReason.trim()) return;
    setExecuting(true);
    try {
      const result = await client.executeCloudflare(plan.plan.planHash, auditReason.trim());
      if (!result.ok) { notify(result.gate.state === "authorization_required" ? "Approving needs a signed-in tenant and workspace." : "The control-plane API didn't run the action."); return; }
      if (result.data.state === "cloudflare_control_disabled") { notify("Cloudflare changes are turned off on the API."); return; }
      setReceipt(JSON.stringify(result.data, null, 2));
      setPlan(null);
      notify(result.data.state === "reconciled" ? "Executed, and Cloudflare's readback matches the plan." : `The action ended as ${result.data.state.replace(/_/g, " ")}.`);
      reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : "The action failed.");
    } finally {
      setExecuting(false);
    }
  };

  return (
    <Screen route="cloudflare" outcome={outcome}>
      <PageHeader
        title="Cloudflare"
        description="Workers, Pages, storage, AI and network resources in the Cloudflare account, read through the official API with the control-plane API's own token. Changes are limited to three governed actions."
        actions={inventory ? <Button disabled={reloading} onClick={reload}><RefreshCw size={15} className={reloading ? "service-spin" : ""} />{reloading ? "Refreshing…" : "Refresh"}</Button> : undefined}
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="Cloudflare resources" />}
      {inventory && <>
        <Panel title="Connection" meta={inventory.note} state={inventory.state === "verified" ? "observed" : inventory.state === "authentication_failed" ? "unavailable" : "required"}>
          <DefinitionList items={[
            ["API token", <ConnectionBadge state={inventory.connection.tokenState} />],
            ["Account ID", inventory.connection.accountConfigured ? "Configured" : "Missing"],
            ["Changes", inventory.connection.controlEnabled ? "Allowed through governed plans" : "Read-only"],
            ["Resource groups read", `${inventory.groups.filter((group) => group.state === "observed").length} of ${kindOrder.length}`],
            ["Governed plans", String(inventory.planCount)],
            ["Checked", formatTime(inventory.connection.observedAt)],
          ]} />
          {inventory.connection.retryAfter && <Notice tone="warning" title="Rate limited">{`Cloudflare asked to wait ${inventory.connection.retryAfter} seconds before the next read.`}</Notice>}
        </Panel>
        {inventory.state === "not_configured" && <Notice title="Cloudflare isn't configured">Set CLOUDFLARE_API_TOKEN as a secret on the API Worker, and CLOUDFLARE_ACCOUNT_ID as a variable. Credentials never go to the browser.</Notice>}
        {inventory.state === "authentication_failed" && <Notice tone="denied" title="Replace the API token">Cloudflare rejected the token. Create a new one with account read permissions, plus Workers and Pages edit only if changes will be allowed.</Notice>}
        {inventory.state === "authorization_required" && <Notice tone="warning" title="Sign-in required">The token may be valid, but resources are shown only to a signed-in tenant and workspace, and sign-in isn't set up yet.</Notice>}
        {inventory.groups.length === 0 && inventory.state !== "verified" && <EmptyState icon={<Cloud size={22} aria-hidden="true" />} title="No resources read">{connectionLabels[inventory.state]}</EmptyState>}
        {inventory.groups.length > 0 && <>
          <Panel title="Resources" meta="One resource group at a time; a group that fails doesn't affect the others" state={inventory.groups.some((group) => group.state !== "observed") ? "unavailable" : "observed"}>
            <div className="cloudflare-resource-select"><label>Resource group<select value={kind} onChange={(event) => setKind(event.target.value as CloudflareResourceKind)}>{kindOrder.map((item) => <option key={item} value={item}>{inventory.groups.find((group) => group.kind === item)?.label ?? item}</option>)}</select></label></div>
            {selectedGroup && <>
              <div className="cloudflare-group-summary"><strong>{selectedGroup.label}</strong><ConnectionBadge state={selectedGroup.state === "observed" ? "verified" : selectedGroup.state === "permission_denied" ? "permission_denied" : selectedGroup.state === "rate_limited" ? "rate_limited" : "unavailable"} /><span>{selectedGroup.count ?? "Unknown number of"} resources{selectedGroup.truncated ? " (first 10 pages)" : ""}</span></div>
              {selectedGroup.reason && <Notice tone="warning" title="This group couldn't be read">{selectedGroup.reason}</Notice>}
              <DataTable headers={["Resource", "State", "Summary"]} rows={resources.map((resource) => [<span className="primary-cell"><strong>{resource.name}</strong><code>{resource.id}</code></span>, resource.state, resource.summary])} />
              {!resources.length && <EmptyState title="No resources in this group" />}
            </>}
          </Panel>
          <Panel title="Governed actions" meta="Each change is planned, approved with a reason, executed, then checked against Cloudflare's readback" state={inventory.connection.controlEnabled ? "required" : "unavailable"}>
            {!inventory.connection.controlEnabled ? <Notice title="Read-only">Changes stay off until CLOUDFLARE_CONTROL_ENABLED is set on the API, which should wait until sign-in is in place.</Notice> : (
              <div className="cloudflare-action-grid">
                <form className="cloudflare-action-form" onSubmit={submitWorker}>
                  <div className="cloudflare-action-heading"><CloudCog size={18} aria-hidden="true" /><div><h3>Worker address</h3><p>{actionDescriptions["cloudflare.worker.subdomain.set"]} The Worker's code doesn't change.</p></div></div>
                  <Field label="Worker name"><input required value={scriptName} onChange={(event) => setScriptName(event.target.value)} placeholder="spine-service-management-api" /></Field>
                  <Field label="workers.dev address"><select value={enabled} onChange={(event) => setEnabled(event.target.value)}><option value="true">On</option><option value="false">Off</option></select></Field>
                  <Button variant="primary" type="submit" disabled={planning}><Play size={14} />Plan the change</Button>
                </form>
                <form className="cloudflare-action-form" onSubmit={submitPages}>
                  <div className="cloudflare-action-heading"><RotateCcw size={18} aria-hidden="true" /><div><h3>Pages deployment</h3><p>Retry a deployment, or roll back to it, by its exact ID.</p></div></div>
                  <Field label="Pages project"><input required value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="spine-service-management" /></Field>
                  <Field label="Deployment ID"><input required value={deploymentId} onChange={(event) => setDeploymentId(event.target.value)} /></Field>
                  <Field label="Action"><select value={pagesOperation} onChange={(event) => setPagesOperation(event.target.value as typeof pagesOperation)}><option value="cloudflare.pages.deployment.retry">Retry the deployment</option><option value="cloudflare.pages.deployment.rollback">Roll back to it</option></select></Field>
                  <Button variant="primary" type="submit" disabled={planning}><Play size={14} />Plan the change</Button>
                </form>
              </div>
            )}
          </Panel>
        </>}
      </>}
      {receipt && <Panel title="Latest receipt" state="executed"><pre className="json-viewer">{receipt}</pre></Panel>}
      {plan?.plan && <Modal title="Approve the change" description={actionDescriptions[plan.plan.operation as CloudflareActionInput["operation"]] ?? "Review the exact plan."} onClose={() => setPlan(null)} footer={<><Button onClick={() => setPlan(null)}>Cancel</Button><Button variant="primary" disabled={!auditReason.trim() || executing} onClick={() => void execute()}><ShieldCheck size={15} />{executing ? "Executing…" : "Approve and execute"}</Button></>}>
        <DefinitionList items={[["Operation", <code>{plan.plan.operation}</code>], ["Plan hash", <code>{plan.plan.planHash}</code>], ["Expected state", <code>{JSON.stringify(plan.plan.expectedState)}</code>], ["Binding", <code>{plan.plan.bindingId}</code>]]} />
        <Notice title="Approval covers this exact plan">Executing calls Cloudflare directly. The receipt counts as reconciled only when Cloudflare's own readback matches the expected state.</Notice>
        <Field label="Reason for approving" hint="Saved with the approved plan"><textarea rows={3} value={auditReason} onChange={(event) => setAuditReason(event.target.value)} placeholder="Why should this exact change go ahead?" /></Field>
      </Modal>}
    </Screen>
  );
}
