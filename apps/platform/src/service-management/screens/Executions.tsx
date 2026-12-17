import { useState } from "react";
import { FileCheck2, RefreshCw } from "lucide-react";
import type { GovernedActionPlan, GovernedExecutionReceipt } from "../../../../../contracts/governed-execution";
import type { ModelDelegationRecord } from "../../../../../contracts/model-delegation";
import { useOutcome } from "../data/context";
import { Button, DataTable, DefinitionList, Modal, PageHeader, Panel } from "../ui";
import { RunDetails } from "./Models";
import { EmptyState, GateNotice, Screen, formatTime } from "./shared";

export function ExecutionsScreen() {
  const { outcome, reload, reloading } = useOutcome((client) => client.executions());
  const [plan, setPlan] = useState<GovernedActionPlan | null>(null);
  const [receipt, setReceipt] = useState<GovernedExecutionReceipt | null>(null);
  const [run, setRun] = useState<ModelDelegationRecord | null>(null);
  const executions = outcome?.ok ? outcome.data : null;

  return (
    <Screen route="executions" outcome={outcome}>
      <PageHeader
        title="Executions"
        description="The record of what the control plane was asked to do: Cloudflare plans and who approved them, the receipts their execution left, and model runs. Each entry shows its own evidence state."
        actions={executions ? <Button disabled={reloading} onClick={reload}><RefreshCw size={15} className={reloading ? "service-spin" : ""} />Refresh</Button> : undefined}
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="governed plans, receipts and model runs" />}
      {executions && <>
        <Panel title="Plans" meta="Frozen Cloudflare changes, approved or not" state={executions.plans.length ? "declared" : "not_observed"}>
          {executions.plans.length === 0
            ? <EmptyState icon={<FileCheck2 size={22} aria-hidden="true" />} title="No plans yet">Plans appear here when a Cloudflare change is planned on the Cloudflare screen.</EmptyState>
            : <DataTable headers={["Plan", "Operation", "Stage", "Approved by", "Created", "Action"]} rows={executions.plans.map((item) => [
                <code>{item.planHash.slice(0, 16)}</code>,
                <code>{item.operation}</code>,
                item.state.replace(/_/g, " "),
                item.approvedBy ?? "Not approved",
                formatTime(item.createdAt),
                <Button size="sm" onClick={(event) => { event.stopPropagation(); setPlan(item); }}>Open</Button>,
              ])} onRow={(index) => setPlan(executions.plans[index])} rowLabel={(index) => `Open plan ${executions.plans[index].planHash.slice(0, 16)}`} />}
        </Panel>
        <Panel title="Receipts" meta="What executing a plan returned, and whether Cloudflare's readback matched" state={executions.receipts.length ? "executed" : "not_observed"}>
          {executions.receipts.length === 0
            ? <EmptyState title="No receipts yet">A receipt is written only when an approved plan is executed.</EmptyState>
            : <DataTable headers={["Receipt", "Plan", "Stage", "Evidence", "Updated", "Action"]} rows={executions.receipts.map((item) => [
                <code>{item.id}</code>,
                <code>{item.planHash.slice(0, 16)}</code>,
                item.stage.replace(/_/g, " "),
                item.evidence.replace(/_/g, " "),
                formatTime(item.updatedAt),
                <Button size="sm" onClick={(event) => { event.stopPropagation(); setReceipt(item); }}>Open</Button>,
              ])} onRow={(index) => setReceipt(executions.receipts[index])} rowLabel={(index) => `Open receipt ${executions.receipts[index].id}`} />}
        </Panel>
        <Panel title="Model runs" meta="Delegated read-only tasks and how they ended" state={executions.runs.length ? "executed" : "not_observed"}>
          {executions.runs.length === 0
            ? <EmptyState title="No model runs yet">Runs appear here after a task is delegated on the Models screen.</EmptyState>
            : <DataTable headers={["Run", "Agent", "State", "Reason", "Created", "Action"]} rows={executions.runs.map((item) => [
                <code>{item.id}</code>,
                item.agentName,
                item.state,
                item.reason ?? "None",
                formatTime(item.createdAt),
                <Button size="sm" onClick={(event) => { event.stopPropagation(); setRun(item); }}>Open</Button>,
              ])} onRow={(index) => setRun(executions.runs[index])} rowLabel={(index) => `Open run ${executions.runs[index].id}`} />}
        </Panel>
      </>}
      {plan && <Modal title="Plan" description={plan.operation} onClose={() => setPlan(null)} drawer>
        <DefinitionList items={[["Plan hash", <code>{plan.planHash}</code>], ["Stage", plan.state.replace(/_/g, " ")], ["Binding", <code>{plan.bindingId}</code>], ["Created by", plan.createdBy], ["Approved by", plan.approvedBy ?? "Not approved"], ["Reason", plan.auditReason ?? "None given"], ["Created", formatTime(plan.createdAt)], ["Updated", formatTime(plan.updatedAt)]]} />
        <h3 className="delegation-section-title">Request</h3>
        <pre className="json-viewer">{JSON.stringify(plan.payload, null, 2)}</pre>
        <h3 className="delegation-section-title">Expected state</h3>
        <pre className="json-viewer">{JSON.stringify(plan.expectedState, null, 2)}</pre>
      </Modal>}
      {receipt && <Modal title="Receipt" description={receipt.id} onClose={() => setReceipt(null)} drawer>
        <DefinitionList items={[["Plan hash", <code>{receipt.planHash}</code>], ["Provider", receipt.provider], ["Stage", receipt.stage.replace(/_/g, " ")], ["Evidence", receipt.evidence.replace(/_/g, " ")], ["Idempotency key", <code>{receipt.idempotencyKey}</code>], ["Created", formatTime(receipt.createdAt)]]} />
        <h3 className="delegation-section-title">Provider receipt</h3>
        <pre className="json-viewer">{JSON.stringify(receipt.providerReceipt, null, 2)}</pre>
        <h3 className="delegation-section-title">Independent readback</h3>
        <pre className="json-viewer">{JSON.stringify(receipt.independentReadback, null, 2)}</pre>
      </Modal>}
      {run && <RunDetails run={run} onClose={() => setRun(null)} />}
    </Screen>
  );
}
