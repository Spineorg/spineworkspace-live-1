import { useState } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { trpc } from "../providers/trpc";
import { getSessionToken } from "../providers/auth";
import { workbenchPlatformUrl } from "../workbench/api-origin";
import { Button, DefinitionList, Metric, Notice, PageHeader, Panel, Pill, Tabs } from "./ui";

type ProfileId = "development" | "customer_zero" | "external";
type ProfileConfig = Record<string, any>;

const profileLabels: Record<ProfileId, string> = {
  development: "Development",
  customer_zero: "Customer Zero · First tenant",
  external: "External customer",
};

export function EnvironmentConfigurationPage() {
  const [profileId, setProfileId] = useState<ProfileId>("development");
  const [section, setSection] = useState("Overview");
  const [readiness, setReadiness] = useState<Record<string, unknown> | null>(null);
  const [checking, setChecking] = useState(false);
  const configuration = trpc.platform.environment.configuration.useQuery(profileId);
  const profile = configuration.data?.profiles[profileId] as ProfileConfig | undefined;

  const checkReadiness = async () => {
    setChecking(true);
    try {
      const token = await getSessionToken();
      const headers = new Headers({ accept: "application/json" });
      if (token) headers.set("authorization", `Bearer ${token}`);
      const response = await fetch(`${workbenchPlatformUrl}/api/health/ready`, { headers, credentials: "same-origin", cache: "no-store" });
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || Array.isArray(result) || !("ready" in result) || typeof result.ready !== "boolean" ||
        !("status" in result) || typeof result.status !== "string" || !("evidence" in result) || typeof result.evidence !== "string" ||
        (!response.ok && !(response.status === 503 && result.ready === false))) throw new Error("readiness_unavailable");
      setReadiness(result as Record<string, unknown>);
    } catch {
      setReadiness({ status: "unavailable", ready: false, evidence: "request_failed" });
    } finally {
      setChecking(false);
    }
  };

  return <div className="flow-page">
    <PageHeader eyebrow="Operate & Administer · Environment bindings" title="Configuration and deployment bindings" description="Public frontend, runtime, persistence, preview policy, health, and headless API contracts for each environment. Secrets and live deployment state stay outside this view." actions={<Button onClick={() => void configuration.refetch()}><RefreshCw size={14} />Refresh configuration</Button>} />
    <Notice title="Declared configuration is not observed deployment">This registry binds environments to supported configurations. It does not claim that a provider, database, host, payment route, or production deployment is active.</Notice>
    {configuration.error && <Notice tone="denied" title={configuration.error.data?.code === "UNAUTHORIZED" ? "Sign in required" : configuration.error.data?.code === "FORBIDDEN" ? "Workspace owner or admin required" : "Environment configuration unavailable"}>Environment bindings are shown to a signed-in, active workspace owner or admin. Reason: <code>{configuration.error.message}</code></Notice>}
    <Tabs items={profileLabels ? Object.values(profileLabels) : []} active={profileLabels[profileId]} onChange={value => setProfileId((Object.keys(profileLabels) as ProfileId[]).find(key => profileLabels[key] === value) ?? "development")} />
    <Tabs items={["Overview", "Frontend & Usability", "Deployment & Runtime", "Bindings & Evidence"]} active={section} onChange={setSection} />

    {section === "Overview" && profile && <>
      <div className="metric-grid">
        <Metric label="Runtime profile" value={profile.runtimeProfile} note={profile.deploymentEnvironment} source="Environment registry" />
        <Metric label="Tenancy mode" value={profile.tenancy.mode} note={profile.tenancy.separateApplication ? "Separate application" : "Shared Platform application"} source="Tenant boundary" />
        <Metric label="Default target" value={profile.deployment.defaultTarget} note={profile.deployment.public ? "Public deployment allowed after approval" : "Non-public development runtime"} source="Deployment binding" />
        <Metric label="Preview" value={profile.preview.enabled ? "Enabled" : "Disabled"} note={profile.preview.fixtures} source="Evidence policy" />
      </div>
      <div className="two-column-grid">
        <Panel title="Tenant and application boundary" state="declared"><DefinitionList items={[["Tenant", profile.tenancy.tenantId], ["Workspace", profile.tenancy.workspaceId], ["Separate application", profile.tenancy.separateApplication ? "Yes" : "No"], ["Embedded surface", profile.tenancy.embeddedSurface ?? "Platform operations"], ["Data classification", profile.tenancy.dataClassification ?? "Runtime-scoped"]]} /></Panel>
        <Panel title="Headless consumption" state="declared"><DefinitionList items={[["tRPC", profile.headless.trpc], ["REST", profile.headless.rest], ["MCP", profile.headless.mcp], ["SDK", profile.headless.sdk], ["Host observation", profile.headless.hostObservation]]} /></Panel>
      </div>
      <Panel title="Frontend tool bindings" meta="Headless consumers use the published contract" state="declared">
        <DefinitionList items={(configuration.data?.frontendTools ?? []).map(tool => [tool.id, `${tool.status} · ${tool.contract}`])} />
      </Panel>
      <Panel title="Readiness observation" meta="Actual process and configuration checks" state={readiness?.ready ? "observed" : "required"} actions={<Button size="sm" onClick={checkReadiness} disabled={checking}><CheckCircle2 size={14} />{checking ? "Checking…" : "Check readiness"}</Button>}>
        {readiness ? <DefinitionList items={[["Status", <Pill>{String(readiness.status)}</Pill>], ["Ready", <Pill>{readiness.ready ? "True" : "False"}</Pill>], ["Evidence", String(readiness.evidence)], ["Observed at", String(readiness.observedAt ?? "Not observed")]]} /> : <p>No readiness request has run. Use Check readiness to call <code>/api/health/ready</code> and display the actual result.</p>}
      </Panel>
    </>}

    {section === "Frontend & Usability" && profile && <>
      <Panel title="Frontend bindings" state="declared"><DefinitionList items={[["Operations application", profile.frontend.operationsApplication], ["Workbench", profile.frontend.workbench], ["Customer Zero", profile.frontend.customerZero], ["Marketing", profile.frontend.marketing], ["Compatibility shell", profile.frontend.compatibilityShell], ["Allowed origins", profile.frontend.allowedOrigins.join(" · ")]]} /></Panel>
      <Panel title="Preview and evidence policy" state={profile.preview.enabled ? "sample" : "required"}><DefinitionList items={[["Preview enabled", profile.preview.enabled ? "True" : "False"], ["Fixtures", profile.preview.fixtures], ["Provider writes", profile.preview.liveProviderWrites], ["Payment collection", profile.preview.paymentCollection]]} /></Panel>
    </>}

    {section === "Deployment & Runtime" && profile && <>
      <Panel title="Deployment binding" state="declared"><DefinitionList items={[["Default target", profile.deployment.defaultTarget], ["Allowed targets", profile.deployment.allowedTargets.join(" · ")], ["Public", profile.deployment.public ? "True" : "False"], ["Approval", profile.deployment.approval]]} /></Panel>
      <Panel title="Persistence bindings" state="declared"><DefinitionList items={[["Organization memory", profile.persistence.organizationMemory], ["Governed execution", profile.persistence.governedExecution], ["Billing", profile.persistence.billing], ["Fabric object provider", profile.persistence.fabricObjectProvider]]} /></Panel>
    </>}

    {section === "Bindings & Evidence" && profile && <>
      <Panel title="Health endpoint bindings" state="declared"><DefinitionList items={[["Liveness", profile.health.liveness], ["Readiness", profile.health.readiness], ["Legacy liveness", profile.health.legacyLiveness], ["Legacy readiness", profile.health.legacyReadiness]]} /></Panel>
      <Panel title="Evidence requirements" state="required"><DefinitionList items={[["Required", profile.evidence.required.length ? profile.evidence.required.join(" · ") : "Development preview only"], ["Observation", profile.evidence.observation]]} /></Panel>
    </>}
  </div>;
}
