import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const campaignsTwins: TwinProfile[] = [
  {
    id: "campaigns-twin",
    label: "Campaigns Twin",
    description: "Campaign performance optimization and audience targeting recommendations.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["campaigns.optimize"],
  },
];

export const campaignsWorkflows: WorkflowDefinition[] = [];

export const campaignsRoles: RoleBinding[] = [
  {
    roleId: "campaign-manager",
    label: "Campaign Manager",
    permissions: ["campaigns.create", "campaigns.optimize"],
    defaultViews: ["dashboard", "active", "audience", "analytics"],
  },
];
