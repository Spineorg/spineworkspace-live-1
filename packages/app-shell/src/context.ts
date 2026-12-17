/**
 * What the shell shows about the signed-in person. The host application resolves it server-side from One
 * Auth and One Access; the shell never reads a session itself. `null` means no verified session: the shell
 * shows the signed-out state and no organization data.
 */
export interface ShellNamed {
  id: string;
  name: string;
}

export interface ShellContext {
  organization: ShellNamed;
  workspace: ShellNamed | null;
  domain: ShellNamed | null;
  account: ShellNamed | null;
  /** The role One Access resolved, as a label. `null` while it is not resolved. */
  role: string | null;
  user: { name: string; initials: string };
}

/** Gateway connection as the host application last verified it. Never inferred by the shell. */
export type ShellGatewayState = "live" | "standby" | "degraded" | "unavailable";

export interface ShellStatus {
  gateway: ShellGatewayState;
  environment?: string;
  contractVersion?: string;
  notes?: string[];
}

export const GATEWAY_LABELS: Record<ShellGatewayState, string> = {
  live: "Live Gateway",
  standby: "Standby",
  degraded: "Degraded",
  unavailable: "Gateway unavailable",
};

export const SIGNED_OUT_STATUS: ShellStatus = {
  gateway: "standby",
  notes: ["No verified session; nothing is read from the Gateway"],
};
