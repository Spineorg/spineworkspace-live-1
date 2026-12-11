/**
 * Desired, active and observed configuration are three different facts.
 *
 *  desired  — what the compiler produced from YAML (hashes).
 *  active   — what a running service reports it actually loaded.
 *  observed — what a health probe says about readiness right now.
 *
 * None is derived from another. A deployment that compiled cleanly is not thereby
 * active, and an active deployment is not thereby ready.
 */

export type DesiredConfiguration = {
  effectiveConfigSha: string;
  tenantViewSha: string;
};

export type ActiveConfiguration = {
  effectiveConfigSha?: string;
  tenantViewSha?: string;
  reportedAt: string;
};

export type ObservedReadiness = {
  status: "ready" | "degraded" | "down";
  checkedAt: string;
};

export type ConfigurationAlignment = "converged" | "drifted" | "unreported";
export type ConfigurationReadiness = ObservedReadiness["status"] | "unobserved";
export type ConfigurationOverall = "ready" | "degraded" | "down" | "drifted" | "unknown";

export type ConfigurationStateAssessment = {
  alignment: ConfigurationAlignment;
  driftedFields: Array<keyof DesiredConfiguration>;
  readiness: ConfigurationReadiness;
  overall: ConfigurationOverall;
};

const COMPARED_FIELDS: Array<keyof DesiredConfiguration> = ["effectiveConfigSha", "tenantViewSha"];

export function assessConfigurationState(input: {
  desired: DesiredConfiguration;
  active?: ActiveConfiguration;
  observed?: ObservedReadiness;
}): ConfigurationStateAssessment {
  const { desired, active, observed } = input;

  const driftedFields = active
    ? COMPARED_FIELDS.filter((field) => active[field] !== undefined && active[field] !== desired[field])
    : [];
  const reportsAll = active ? COMPARED_FIELDS.every((field) => active[field] !== undefined) : false;

  const alignment: ConfigurationAlignment = !active
    ? "unreported"
    : driftedFields.length > 0
      ? "drifted"
      : reportsAll
        ? "converged"
        : "unreported";

  const readiness: ConfigurationReadiness = observed ? observed.status : "unobserved";

  let overall: ConfigurationOverall;
  if (alignment === "drifted") overall = "drifted";
  else if (alignment === "unreported" || readiness === "unobserved") overall = "unknown";
  else overall = readiness;

  return { alignment, driftedFields, readiness, overall };
}
