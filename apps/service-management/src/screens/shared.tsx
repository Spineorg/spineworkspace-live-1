import type { ReactNode } from "react";
import type { ProbeState } from "@spineworkspace/service-management/inventory";
import type { Gate, Outcome } from "../data/client";
import { Notice } from "../ui";

export type RouteId = "overview" | "readiness" | "services" | "topology" | "runners" | "mcp-infra" | "observations" | "cloudflare" | "models" | "executions" | "secrets";

/** The screen's root. `data-state` tells tests and assistive tooling whether data loaded or which gate applies. */
export function Screen({ route, outcome, children }: { route: RouteId; outcome: Outcome<unknown> | null; children: ReactNode }) {
  const state = outcome === null ? "loading" : outcome.ok ? "ready" : outcome.gate.state;
  return <main id="main" tabIndex={-1} className="screen" data-screen={route} data-state={state} aria-busy={outcome === null}>{children}</main>;
}

const reasons: Record<string, string> = {
  sign_in_not_configured: "sign-in isn't set up for this API yet",
  one_auth_required: "sign in to continue",
  one_auth_token_invalid: "your session is invalid or has expired",
  session_token_unavailable: "the session could not supply a Spine runtime token",
  request_failed: "the request didn't reach it",
  http_error: "it answered with an error",
};

/** Explains why a view has no data and what makes it appear. `subject` names what is missing, in plural. */
export function GateNotice({ gate, subject }: { gate: Gate; subject: string }) {
  if (gate.state === "api_not_connected") {
    return <Notice title="API not connected">{`${capitalize(subject)} come from the control-plane API, and this build isn't connected to one. Build the app with VITE_SERVICE_MANAGEMENT_API_URL set to the API's address.`}</Notice>;
  }
  if (gate.state === "api_unavailable") {
    return <Notice tone="denied" title="API unavailable">{`The control-plane API didn't answer, so ${subject} can't be shown (${reasons[gate.reason] ?? gate.reason}). Check that the Worker is deployed and that its /health endpoint responds.`}</Notice>;
  }
  if (gate.reason === "insufficient_scope" || gate.reason === "runtime_scope_required") {
    return <Notice tone="denied" title="Access restricted">Your current workspace or role does not allow this operation.</Notice>;
  }
  return <Notice tone="warning" title="Sign-in required">{`The API shows ${subject} only to a signed-in tenant and workspace, and ${reasons[gate.reason] ?? gate.reason}.`}</Notice>;
}

export const probeLabels: Record<ProbeState, string> = {
  healthy: "Healthy",
  reachable: "Reachable",
  degraded: "Degraded",
  unavailable: "Unavailable",
  mismatch: "Identity mismatch",
  not_configured: "Not probed",
  configuration_invalid: "Invalid URL",
  unsupported: "No HTTP probe",
};

export type ProbeTone = "healthy" | "reachable" | "pending" | "denied" | "empty";

export function probeTone(state: ProbeState): ProbeTone {
  if (state === "healthy") return "healthy";
  if (state === "reachable") return "reachable";
  if (state === "degraded" || state === "configuration_invalid") return "pending";
  if (state === "unavailable" || state === "mismatch") return "denied";
  return "empty";
}

export function StatusBadge({ state }: { state: ProbeState }) {
  return <span className={`service-status service-status-${probeTone(state)}`}><i aria-hidden="true" />{probeLabels[state]}</span>;
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return <div className="service-empty">{icon}<strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

/** A timestamp in the reader's locale, or a dash when there is none. */
export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
