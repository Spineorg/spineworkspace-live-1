import { useState } from "react";
import type { DeploymentRunner, WorkloadRunner } from "@spineworkspace/service-management/inventory";
import { useOutcome } from "../data/context";
import { useNotify } from "../notify";
import { Button, DataTable, PageHeader, Panel } from "../ui";
import { copyText } from "../utils";
import { RunnerDetails, WorkloadDetails } from "./details";
import { GateNotice, Screen } from "./shared";

export function RunnersScreen() {
  const { outcome } = useOutcome((client) => client.runners());
  const notify = useNotify();
  const [runner, setRunner] = useState<DeploymentRunner | null>(null);
  const [workload, setWorkload] = useState<WorkloadRunner | null>(null);
  const runners = outcome?.ok ? outcome.data : null;

  const copyCommand = async (command: string) => {
    notify(await copyText(command) ? "Copied the command." : "Couldn't copy. Select the command and copy it instead.");
  };

  return (
    <Screen route="runners" outcome={outcome}>
      <PageHeader
        title="Runners"
        description="Where each service is declared to run, from local processes to Cloudflare, and the jobs that build, migrate and release it. None of these is assumed to be running."
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="runner declarations" />}
      {runners && <>
        <Panel title="Deployment runners" meta={`${runners.deployment.length} declared environments`} state="declared">
          <DataTable
            headers={["Runner", "Environment", "Covers", "Kind", "Evidence", "Action"]}
            rows={runners.deployment.map((item) => [
              <span className="primary-cell"><strong>{item.label}</strong><code>{item.id}</code></span>,
              item.environment,
              <span className="service-layer">{item.serviceIds.length} {item.serviceIds.length === 1 ? "component" : "components"}<small>{item.coverage} coverage</small></span>,
              item.kind.replace(/_/g, " "),
              item.evidence,
              <Button size="sm" onClick={(event) => { event.stopPropagation(); setRunner(item); }}>Inspect</Button>,
            ])}
            onRow={(index) => setRunner(runners.deployment[index])}
            rowLabel={(index) => `Inspect ${runners.deployment[index].label}`}
          />
        </Panel>
        <Panel title="Workload runners" meta={`${runners.workload.length} jobs and execution surfaces in code`} state="declared">
          <DataTable
            headers={["Workload", "Owner", "Entry", "State", "Action"]}
            rows={runners.workload.map((item) => [
              <span className="primary-cell"><strong>{item.label}</strong><code>{item.id}</code></span>,
              item.owner,
              <code>{item.entry}</code>,
              item.state,
              <Button size="sm" onClick={(event) => { event.stopPropagation(); setWorkload(item); }}>Inspect</Button>,
            ])}
            onRow={(index) => setWorkload(runners.workload[index])}
            rowLabel={(index) => `Inspect ${runners.workload[index].label}`}
          />
        </Panel>
      </>}
      {runner && <RunnerDetails runner={runner} onClose={() => setRunner(null)} onCopy={(command) => void copyCommand(command)} />}
      {workload && <WorkloadDetails runner={workload} onClose={() => setWorkload(null)} />}
    </Screen>
  );
}
