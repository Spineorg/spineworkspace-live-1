import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const operationsTwins: TwinProfile[] = [
  {
    id: "ops-twin",
    label: "Operations Twin",
    description:
      "Process optimization, workflow analysis, and operational efficiency recommendations.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["ops.process.optimize"],
  },
];

export const operationsWorkflows: WorkflowDefinition[] = [
  {
    id: "workflow-failure-alert",
    label: "Workflow Failure Alert",
    description: "Alerts ops team of workflow failures.",
    trigger: "signal",
    capabilityRef: "ops.workflow.create",
    governancePolicy: "allowed",
  },
];

export const operationsRoles: RoleBinding[] = [
  {
    roleId: "ops-manager",
    label: "Operations Manager",
    permissions: ["ops.workflow.create", "ops.process.optimize"],
    defaultViews: ["dashboard", "command-center", "workflows", "processes", "analytics"],
  },
];
