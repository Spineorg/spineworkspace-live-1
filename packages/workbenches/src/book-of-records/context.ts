import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const bookOfRecordsTwins: TwinProfile[] = [
  {
    id: "bor-twin",
    label: "Org Memory Twin",
    description: "Decision record management, lineage tracing, and reconciliation analysis.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["bor.lineage.trace"],
  },
];

export const bookOfRecordsWorkflows: WorkflowDefinition[] = [];

export const bookOfRecordsRoles: RoleBinding[] = [
  {
    roleId: "records-manager",
    label: "Records Manager",
    permissions: ["bor.decision.record", "bor.lineage.trace"],
    defaultViews: ["dashboard", "entities", "decisions", "audit-trail", "compliance"],
  },
];
