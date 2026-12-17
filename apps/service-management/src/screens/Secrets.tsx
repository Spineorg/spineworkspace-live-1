import { KeyRound, RefreshCw } from "lucide-react";
import type { SecretRefState } from "@spineworkspace/service-management/views";
import { useOutcome } from "../data/context";
import { Button, DataTable, Notice, PageHeader, Panel } from "../ui";
import { GateNotice, Screen, formatTime } from "./shared";

const secretLabels: Record<SecretRefState, { label: string; tone: string }> = {
  present: { label: "Present", tone: "healthy" },
  missing: { label: "Missing", tone: "denied" },
  denied: { label: "No access", tone: "denied" },
  unreadable: { label: "Unreadable", tone: "pending" },
  not_checked: { label: "Not checked", tone: "empty" },
};

function SecretBadge({ state }: { state: SecretRefState }) {
  const { label, tone } = secretLabels[state];
  return <span className={`service-status service-status-${tone}`}><i aria-hidden="true" />{label}</span>;
}

export function SecretsScreen() {
  const { outcome, reload, reloading } = useOutcome((client) => client.secrets());
  const view = outcome?.ok ? outcome.data : null;
  const present = view?.refs.filter((ref) => ref.state === "present").length ?? 0;
  return (
    <Screen route="secrets" outcome={outcome}>
      <PageHeader
        title="Secrets"
        description="The secrets the control-plane API needs, and whether Infisical holds each one. Values stay in Infisical and inside the API; this screen shows names and states only."
        actions={view ? <Button disabled={reloading} onClick={reload}><RefreshCw size={15} className={reloading ? "service-spin" : ""} />Check again</Button> : undefined}
      />
      {outcome && !outcome.ok && <GateNotice gate={outcome.gate} subject="secret states" />}
      {view && <>
        {view.connection === "not_configured" && <Notice title="Infisical isn't bound to the API">Add INFISICAL_TOKEN to the Cloudflare Secrets Store with Workers scope, and set INFISICAL_PROJECT_ID on the API Worker. Nothing is checked until both exist.</Notice>}
        {view.connection === "authentication_failed" && <Notice tone="denied" title="Infisical rejected the token">Replace INFISICAL_TOKEN in the Cloudflare Secrets Store with a machine identity token that can read this project.</Notice>}
        {view.connection === "unavailable" && <Notice tone="warning" title="Some secrets couldn't be read">The token may not have access to every secret, or Infisical didn't answer for some of them.</Notice>}
        <Panel title="Declared secrets" meta={`${present} of ${view.refs.length} present in the ${view.environment} environment, checked ${formatTime(view.checkedAt)}`} state={view.connection === "verified" ? "observed" : view.connection === "not_configured" ? "required" : "unavailable"}>
          <DataTable
            headers={["Secret", "Used by", "Purpose", "State"]}
            rows={view.refs.map((ref) => [
              <span className="primary-cell"><strong><code>{ref.name}</code></strong></span>,
              ref.usedBy === "cloudflare" ? "Cloudflare" : "Models",
              ref.purpose,
              <SecretBadge state={ref.state} />,
            ])}
          />
        </Panel>
        <p className="secrets-note"><KeyRound size={15} aria-hidden="true" />{view.note}</p>
      </>}
    </Screen>
  );
}
