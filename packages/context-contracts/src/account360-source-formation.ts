/**
 * @deprecated Prefer {@link evaluateProjectionCoverage} and semantic
 * {@link ContextDomainId} from `./projection-coverage-contract.ts`.
 *
 * Legacy source-family helper retained for transitional imports.
 */

import {
  evaluateProjectionCoverage,
  ACCOUNT_360_COVERAGE_CONTRACT,
  type ProjectionEligibilityState,
} from "./projection-coverage-contract";

export type Account360SourceFamily =
  | "crm"
  | "billing"
  | "support"
  | "mail"
  | "collaboration";

export const ACCOUNT_360_REQUIRED_SOURCE_FAMILIES: readonly Account360SourceFamily[] = [
  "crm",
  "billing",
  "support",
  "mail",
  "collaboration",
] as const;

export type Account360SourceFormationState = "not_formed" | "forming" | "formed";

export interface Account360SourceFormation {
  state: Account360SourceFormationState;
  formed: boolean;
  required: Account360SourceFamily[];
  connected: Account360SourceFamily[];
  missing: Account360SourceFamily[];
  reason: string;
}

const FAMILY_CAPABILITY: Record<Account360SourceFamily, string> = {
  crm: "crm.account.read",
  billing: "billing.invoice.read",
  support: "support.ticket.read",
  mail: "email.send",
  collaboration: "chat.message.read",
};

function eligibilityToFormationState(
  eligibility: ProjectionEligibilityState
): Account360SourceFormationState {
  if (eligibility === "READY") return "formed";
  if (eligibility === "PARTIAL") return "forming";
  return "not_formed";
}

export function assessAccount360SourceFormation(
  connectedFamilies: readonly Account360SourceFamily[] = []
): Account360SourceFormation {
  const required = [...ACCOUNT_360_REQUIRED_SOURCE_FAMILIES];
  const connected = [...new Set(connectedFamilies)].filter((f): f is Account360SourceFamily =>
    required.includes(f)
  );
  const missing = required.filter((family) => !connected.includes(family));
  const capabilityIds = [
    ...connected.map((f) => FAMILY_CAPABILITY[f]),
    ...(connected.length === required.length ? (["work.task.read"] as const) : []),
  ];
  const evaluation = evaluateProjectionCoverage(ACCOUNT_360_COVERAGE_CONTRACT, { capabilityIds });

  return {
    state: eligibilityToFormationState(evaluation.eligibility),
    formed: evaluation.eligibility === "READY",
    required,
    connected,
    missing,
    reason: evaluation.reason,
  };
}
