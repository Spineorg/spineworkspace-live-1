import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const revopsTwins: TwinProfile[] = [
  {
    id: "revops-twin",
    label: "RevOps Twin",
    description:
      "Pipeline analytics, forecast modeling, territory optimization, and quota planning.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["revops.forecast.generate"],
  },
];

export const revopsWorkflows: WorkflowDefinition[] = [
  {
    id: "forecast-review",
    label: "Forecast Review",
    description: "Weekly forecast review and commit adjustment.",
    trigger: "schedule",
    capabilityRef: "revops.forecast.generate",
    governancePolicy: "allowed",
  },
  {
    id: "territory-rebalance",
    label: "Territory Rebalance",
    description: "Quarterly territory rebalancing based on performance.",
    trigger: "manual",
    capabilityRef: "revops.territory.assign",
    governancePolicy: "approval_required",
  },
];

export const revopsRoles: RoleBinding[] = [
  {
    roleId: "revops-analyst",
    label: "RevOps Analyst",
    permissions: ["revops.forecast.generate"],
    defaultViews: ["dashboard", "pipeline", "forecast", "metrics", "analytics"],
  },
  {
    roleId: "revops-manager",
    label: "RevOps Manager",
    permissions: [
      "revops.forecast.generate",
      "revops.territory.assign",
      "revops.quota.set",
      "revops.commission.calculate",
    ],
    defaultViews: ["dashboard", "pipeline", "forecast", "territories", "quota", "commissions"],
  },
];
