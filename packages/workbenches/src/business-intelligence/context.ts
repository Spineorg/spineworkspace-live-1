import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const businessIntelligenceTwins: TwinProfile[] = [
  {
    id: "bi-twin",
    label: "BI Twin",
    description:
      "Data analysis, anomaly detection, report recommendations, and insight generation.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["bi.insight.generate"],
  },
];

export const businessIntelligenceWorkflows: WorkflowDefinition[] = [];

export const businessIntelligenceRoles: RoleBinding[] = [
  {
    roleId: "bi-analyst",
    label: "BI Analyst",
    permissions: ["bi.report.create", "bi.insight.generate"],
    defaultViews: ["dashboard", "reports", "data-sources", "analytics"],
  },
];
