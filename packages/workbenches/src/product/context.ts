import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const productTwins: TwinProfile[] = [
  {
    id: "product-twin",
    label: "Product Twin",
    description: "Roadmap prioritization, feedback analysis, and feature impact assessment.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["product.roadmap.plan", "product.feedback.analyze"],
  },
];

export const productWorkflows: WorkflowDefinition[] = [
  {
    id: "feature-request-triage",
    label: "Feature Request Triage",
    description: "Auto-triage and categorize incoming feature requests.",
    trigger: "event",
    capabilityRef: "product.feature.create",
    governancePolicy: "allowed",
  },
];

export const productRoles: RoleBinding[] = [
  {
    roleId: "product-manager",
    label: "Product Manager",
    permissions: ["product.roadmap.plan", "product.feature.create", "product.feedback.analyze"],
    defaultViews: ["dashboard", "roadmap", "features", "feedback", "analytics"],
  },
];
