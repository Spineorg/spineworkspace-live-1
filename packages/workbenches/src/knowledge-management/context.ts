import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const knowledgeManagementTwins: TwinProfile[] = [
  {
    id: "km-twin",
    label: "Knowledge Twin",
    description: "Content gap analysis, article recommendations, and knowledge organization.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["km.content.suggest"],
  },
];

export const knowledgeManagementWorkflows: WorkflowDefinition[] = [];

export const knowledgeManagementRoles: RoleBinding[] = [
  {
    roleId: "knowledge-manager",
    label: "Knowledge Manager",
    permissions: ["km.article.create", "km.content.suggest"],
    defaultViews: ["dashboard", "knowledge-base", "documents", "analytics"],
  },
];
