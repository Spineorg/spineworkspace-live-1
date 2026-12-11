import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const technicalAccountSuccessTwins: TwinProfile[] = [
  {
    id: "tas-twin",
    label: "Technical Account Twin",
    description:
      "Technical health monitoring, implementation guidance, architecture review, and integration analysis.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["tas.health.assess", "tas.architecture.review"],
  },
];

export const technicalAccountSuccessWorkflows: WorkflowDefinition[] = [
  {
    id: "api-incident-alert",
    label: "API Incident Alert",
    description: "Alerts TAM of API degradation for their accounts.",
    trigger: "signal",
    capabilityRef: "tas.health.assess",
    governancePolicy: "allowed",
  },
];

export const technicalAccountSuccessRoles: RoleBinding[] = [
  {
    roleId: "tam",
    label: "Technical Account Manager",
    permissions: ["tas.health.assess", "tas.implementation.track", "tas.architecture.review"],
    defaultViews: ["dashboard", "technical-health", "implementation", "api-portfolio", "analytics"],
  },
];
