import { useMemo } from "react";
import { trpc } from "../providers/trpc";
import { useFlow } from "../flow/context";
import { Button, Notice, Panel } from "../flow/ui";
import { SurfaceView } from "./SurfaceView";
import { ConsoleNav } from "./ConsoleNav";
import { adminOverviewRegistration, adminSurfaceLinks } from "./registry";
import type { SurfacePayload } from "./types";

/** Recovered Estate overview composed from existing Platform APIs, not a second backend. */
export function AdminOverviewPage() {
  const { navigate } = useFlow();
  const inventoryQuery = trpc.platform.serviceManagement.inventory.useQuery();
  const environmentQuery = trpc.platform.environment.configuration.useQuery();
  const decisionsQuery = trpc.platform.architecture.decisions.useQuery();

  const payload = useMemo<SurfacePayload>(() => {
    const services = inventoryQuery.data?.services ?? [];
    const runners = inventoryQuery.data?.runners ?? [];
    const decisions = decisionsQuery.data?.decisions ?? [];
    const environment = environmentQuery.data;
    const observed = services.filter(service => service.observation.observedAt !== null);
    const healthy = services.filter(service => ["healthy", "reachable"].includes(service.observation.state));
    const accepted = decisions.filter(decision => decision.status === "accepted");
    const pending = decisions.filter(decision => (decision.pendingEvidence?.length ?? 0) > 0);
    const failed = [inventoryQuery, environmentQuery, decisionsQuery].find(query => query.isError);
    const loaded = inventoryQuery.isSuccess && environmentQuery.isSuccess && decisionsQuery.isSuccess;

    const notices: SurfacePayload["notices"] = [
      {
        tone: "policy",
        title: "Read-only recovered Admin surface",
        body: "Declarations and observations remain separate. No operator role, live estate health, deployment, or reconciliation is inferred.",
      },
    ];
    if (failed) {
      notices.push({
        tone: "destructive",
        title: "A surface data source is unavailable",
        body: failed.error instanceof Error ? failed.error.message : "The Platform API did not answer.",
      });
    } else if (loaded && observed.length < services.length) {
      notices.push({
        tone: "warning",
        title: `${services.length - observed.length} services have not been probed`,
        body: "Their declarations remain visible with an explicit unobserved state.",
      });
    }

    return {
      id: adminOverviewRegistration.id,
      title: adminOverviewRegistration.title,
      description: "Readiness, service declarations, environment configuration, and Decision Center evidence recovered into one operator surface.",
      state: failed ? "unavailable" : loaded ? "partial" : "not-configured",
      observedAt: new Date().toISOString(),
      notices,
      metrics: [
        { label: "Declared services", value: String(services.length), tone: "info", hint: `${runners.length} declared runners` },
        { label: "Observed healthy", value: `${healthy.length}/${services.length}`, tone: healthy.length === services.length && services.length > 0 ? "success" : "warning", hint: `${observed.length} probed` },
        { label: "Accepted decisions", value: String(accepted.length), tone: "info", hint: `${decisions.length} register entries` },
        { label: "Decisions with pending evidence", value: String(pending.length), tone: pending.length > 0 ? "warning" : "success", hint: "Pending is not production-ready" },
      ],
      tables: [
        {
          title: "Service declarations and observations",
          description: "Every declared service remains visible, including services that were not probed.",
          columns: [
            { key: "service", label: "Service" },
            { key: "layer", label: "Layer" },
            { key: "observation", label: "Observation" },
            { key: "contract", label: "Contract", mono: true },
          ],
          rows: services.map(service => ({
            service: service.id,
            layer: service.layer,
            observation: service.observation.state,
            contract: service.contract,
          })),
          emptyMessage: inventoryQuery.isLoading ? "Loading the declared service inventory…" : "No service declaration was returned.",
          state: failed ? "unavailable" : loaded ? "partial" : "not-configured",
        },
        {
          title: "Decision Center evidence queue",
          description: "Accepted decisions with evidence still outstanding.",
          columns: [
            { key: "decision", label: "Decision" },
            { key: "status", label: "Implementation" },
            { key: "pending", label: "Pending evidence" },
          ],
          rows: pending.map(decision => ({
            decision: decision.id,
            status: decision.implementationStatus ?? decision.status,
            pending: String(decision.pendingEvidence?.length ?? 0),
          })),
          emptyMessage: "No pending Decision Center evidence was returned.",
          state: pending.length > 0 ? "partial" : "ok",
        },
      ],
      fieldGroups: [
        {
          title: "Environment registry",
          fields: [
            { label: "Registry version", value: environment?.version ?? "unavailable", mono: true },
            { label: "Profiles", value: Object.keys(environment?.profiles ?? {}).join(", ") || "unavailable" },
            { label: "Frontend contracts", value: environment?.frontendTools?.map(tool => `${tool.id}:${tool.status}`).join(", ") || "unavailable" },
            { label: "Evidence", value: environment?.evidence ?? "unavailable" },
          ],
        },
        {
          title: "Outstanding evidence",
          fields: pending.length > 0
            ? pending.map(decision => ({
                label: decision.id,
                value: decision.pendingEvidence?.join(" · ") ?? "None",
              }))
            : [{ label: "Decision Center", value: "No pending evidence" }],
        },
      ],
      evidence: [
        { source: "contracts/service-management.ts", detail: "Declared service and runner manifests" },
        { source: "config/environments/registry.json", detail: environment?.evidence ?? "Repository declarations" },
        { source: "config/architecture/decision-register.json", detail: "Accepted decisions and pending evidence" },
      ],
    };
  }, [inventoryQuery, environmentQuery, decisionsQuery]);

  return (
    <>
      <SurfaceView payload={payload} />
      <div className="flow-page">
        <Notice title="No elevated operator action">
          This recovered surface is read-only. Use the existing governed pages for any change or execution proposal.
        </Notice>
        <Panel title="Recovered operator surfaces" meta="The original Admin registry adapted to the Platform hash router">
          <ConsoleNav links={adminSurfaceLinks} />
        </Panel>
        <Panel title="Correct next step" meta="Service Management">
          <Button variant="primary" onClick={() => navigate("services")}>Open Service Management</Button>
        </Panel>
      </div>
    </>
  );
}
