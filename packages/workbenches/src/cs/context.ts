import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const csTwins: TwinProfile[] = [
  {
    id: "cs-twin",
    label: "CS Twin",
    description: "Customer health monitoring, churn prediction, and engagement recommendations.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["cs.portfolio.review"],
  },
];

export const csWorkflows: WorkflowDefinition[] = [
  {
    id: "cs-churn-alert",
    label: "Churn Alert",
    description: "Alerts CS leadership of churn risk.",
    trigger: "signal",
    capabilityRef: "cs.engagement.log",
    governancePolicy: "allowed",
  },
];

export const csRoles: RoleBinding[] = [
  {
    roleId: "csm",
    label: "Customer Success Manager",
    permissions: ["cs.portfolio.review", "cs.engagement.log"],
    defaultViews: ["dashboard", "portfolio", "renewals", "engagement-log"],
  },
];
