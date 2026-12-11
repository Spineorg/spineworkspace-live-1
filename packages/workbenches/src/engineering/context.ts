import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const engineeringTwins: TwinProfile[] = [
  {
    id: "engineering-twin",
    label: "Engineering Twin",
    description:
      "Sprint planning, code review assistance, incident triage, and architecture recommendations.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["eng.code.review", "eng.architecture.analyze"],
  },
];

export const engineeringWorkflows: WorkflowDefinition[] = [
  {
    id: "incident-escalation",
    label: "Incident Escalation",
    description: "Escalates unacknowledged sev1/sev2 incidents.",
    trigger: "signal",
    capabilityRef: "eng.incident.manage",
    governancePolicy: "allowed",
  },
  {
    id: "deploy-rollback",
    label: "Deploy Rollback",
    description: "Automatic rollback on deployment failure.",
    trigger: "signal",
    capabilityRef: "eng.incident.manage",
    governancePolicy: "approval_required",
  },
];

export const engineeringRoles: RoleBinding[] = [
  {
    roleId: "engineer",
    label: "Engineer",
    permissions: ["eng.task.create", "eng.code.review"],
    defaultViews: ["dashboard", "sprints", "tasks", "bugs", "code-reviews"],
  },
  {
    roleId: "eng-manager",
    label: "Engineering Manager",
    permissions: [
      "eng.task.create",
      "eng.incident.manage",
      "eng.code.review",
      "eng.architecture.analyze",
    ],
    defaultViews: ["dashboard", "sprints", "deployments", "incidents", "analytics"],
  },
];
