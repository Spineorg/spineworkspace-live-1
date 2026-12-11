import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const brandstoreTwins: TwinProfile[] = [
  {
    id: "brand-twin",
    label: "Brand Twin",
    description: "Brand compliance checking, asset organization, and content recommendations.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["brand.compliance.check"],
  },
];

export const brandstoreWorkflows: WorkflowDefinition[] = [];

export const brandstoreRoles: RoleBinding[] = [
  {
    roleId: "brand-manager",
    label: "Brand Manager",
    permissions: ["brand.asset.upload", "brand.compliance.check"],
    defaultViews: ["dashboard", "assets", "guidelines", "templates"],
  },
];
