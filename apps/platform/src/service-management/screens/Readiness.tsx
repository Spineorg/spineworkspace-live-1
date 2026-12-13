import { useState } from "react";
import { RefreshCw } from "lucide-react";
import registry from "../../../../../contracts/service-management-endpoints.json";
import { useClient, useOutcome } from "../data/context";
import { useObservations } from "../data/observations";
import { Button, Notice, PageHeader, Panel, SearchField } from "../ui";
import { GateNotice, Screen } from "./shared";
import { useRouteHref } from "../route";

const accessLabels: Record<string, string> = {
  public: "Public", mixed: "Session dependent", workspace: "Workspace", operator: "Operator",
};

function EndpointList() {
  const href = useRouteHref();
  const [query, setQuery] = useState("");
  const [access, setAccess] = useState("");
  const entries = registry.endpoints.filter((item) =>
    (!access || item.access === access) &&
    [item.method, item.path, item.scope ?? "", item.purpose, ...item.screens, ...item.fields]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <Panel title="Endpoint registry" state="declared" meta={`${entries.length} of ${registry.endpoints.length} routes · ${registry.contract}`}>
    <div className="service-toolbar">
      <SearchField value={query} onChange={setQuery} placeholder="Find a route, screen, field or scope" />
      <select aria-label="Filter access" value={access} onChange={(event) => setAccess(event.target.value)}>
        <option value="">All access levels</option>
        {Object.entries(accessLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
    <p className="release-note">These are the routes expected by this build. Expanding a row reads the contract without calling the endpoint.</p>
    {entries.length === 0 && <p>No routes match. <button className="f-button" onClick={() => { setQuery(""); setAccess(""); }}>Clear filters</button></p>}
    {entries.map((item) => <details className="release-route" key={item.method + item.path}>
      <summary><span>{item.method}</span><code>{item.path}</code><small>{accessLabels[item.access]}</small></summary>
      <p>{item.purpose}</p>
      {item.scope && <p><strong>Signed scope</strong> <code>{item.scope}</code>{item.access === "operator" || item.scope !== registry.readerScope ? " plus workspace read access and the authorized operator workspace." : ""}</p>}
      <p><strong>Response fields</strong> {item.fields.join(", ")}</p>
      <div className="release-links">{item.screens.length ? item.screens.map((screen) =>
        <a key={screen} href={href(screen)}>{screen === "readiness" ? "Release checks" : screen[0].toUpperCase() + screen.slice(1)}</a>) : "API only"}</div>
    </details>)}
  </Panel>;
}

type Check = { name: string; pass: boolean; value: string; detail: string };

export function ReadinessScreen() {
  const href = useRouteHref();
  const client = useClient();
  const { outcome, reload, reloading } = useOutcome((source) => source.readiness());
  const { session, observations } = useObservations();
  const checks = outcome?.ok ? outcome.data.checks : null;
  const access = session.outcome?.ok ? session.outcome.data : null;
  const preview = client.mode === "preview";
  const pending = reloading || session.reloading;
  const signed = access?.state === "verified";
  const local = access?.state === "development" || checks?.identity === "development";
  const self = observations["service-management-api"];
  const observed = self?.state === "healthy";
  const results: Check[] = [
    { name: "Worker contract", pass: outcome?.ok === true, value: checks ? registry.contract : "Not verified",
      detail: "The console must reach the expected Service Management API from this origin." },
    { name: "Database", pass: checks?.database === "ready" && outcome?.ok === true && outcome.data.status === "ready",
      value: checks?.database === "ready" ? "Tables present" : checks?.database === "tables_missing" ? "Tables missing" : checks?.database === "unreachable" ? "Unreachable" : "Not verified",
      detail: "Hyperdrive must reach the control-plane database and find all five required tables." },
    { name: "Secret manager", pass: checks?.secrets === "verified",
      value: checks?.secrets === "verified" ? "Access verified" : checks?.secrets === "not_configured" ? "Not configured" : checks?.secrets === "authentication_failed" ? "Access denied" : "Not verified",
      detail: "Infisical must accept a metadata request. Individual provider credentials need their own checks." },
    { name: "One Auth", pass: signed && checks?.identity === "configured",
      value: local ? "Development identity" : signed ? (checks?.identity === "configured" ? "Session verified" : "Check configuration") : checks?.identity === "not_configured" ? "Not configured" : access?.state === "signed_out" ? "Signed out" : "Not verified",
      detail: "The Worker must verify a signed session and workspace membership. Configuration alone is insufficient." },
    { name: "Operator permission", pass: signed && access?.canProbe === true,
      value: local ? "Development only" : signed ? (access?.canProbe ? "Probe permitted" : "Read only") : "Not verified",
      detail: "A probe requires service-management.read and service-management.probe in the configured operator workspace." },
    { name: "API probe", pass: observed && !local && signed && access?.canProbe === true,
      value: self?.state === "not_configured" ? "No target URL" : observed ? (local ? "Local response" : "Healthy response") : self?.observedAt ? "Needs attention" : "Not observed",
      detail: self?.observedAt ? "Last check in this session · " + new Date(self.observedAt).toLocaleString() : "Run a probe of service-management-api from Observations to verify the configured target." },
  ];
  const passed = results.filter((item) => item.pass).length;
  const complete = !pending && !local && !preview && passed === results.length;
  const label = preview ? "Preview only" : pending ? "Checking" : local ? "Development only" : complete ? "Technical checks passed" : "Release checks incomplete";
  const rerun = () => { session.reload(); reload(); };
  return <Screen route="readiness" outcome={outcome}>
    <PageHeader title="Release checks" description="Check the console and its API before enabling integrations. These checks never deploy resources or send a provider write."
      actions={!preview && <Button disabled={pending} onClick={rerun}><RefreshCw size={16} />Refresh checks</Button>} />
    {preview && <Notice title="Declaration preview">No API URL was supplied to this build. You can inspect the inventory, topology and route contracts offline. Runtime checks require the connected console.</Notice>}
    {!preview && outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="readiness checks" />}
    {!preview && session.outcome && !session.outcome.ok && <GateNotice gate={session.outcome.gate} subject="session permissions" />}
    <Panel title={label} meta={pending ? "Reading API evidence" : `${passed} of ${results.length} technical checks passed`} state={preview ? "not_observed" : complete ? "observed" : "required"}>
      <div className="release-checks" aria-live="polite" aria-busy={pending}>
        {results.map((result) => <div key={result.name} className="release-check" data-passed={result.pass && !pending}>
          <strong>{result.name}</strong><span>{pending ? "Checking…" : result.value}</span><p>{result.detail}</p>
        </div>)}
      </div>
      <p className="release-note">Refresh reads configuration and access. It does not rerun probes. A release still needs the expected build, a second tenant isolation test and a verified provider round trip.</p>
      <div className="release-links"><a href={href("observations")}>Inspect observations</a><a href={href("secrets")}>Review secret references</a><a href={href("executions")}>Inspect receipts</a></div>
    </Panel>
    <EndpointList />
  </Screen>;
}
