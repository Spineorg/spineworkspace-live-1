import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const marketingTwins: TwinProfile[] = [
  {
    id: "marketing-twin",
    label: "Marketing Twin",
    description:
      "Campaign optimization, content recommendations, audience segmentation, and attribution analysis.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: [
      "marketing.content.generate",
      "marketing.audience.segment",
      "marketing.attribution.analyze",
    ],
  },
];

export const marketingWorkflows: WorkflowDefinition[] = [
  {
    id: "campaign-launch",
    label: "Campaign Launch",
    description: "Campaign launch checklist and approval flow.",
    trigger: "manual",
    capabilityRef: "marketing.campaign.create",
    governancePolicy: "approval_required",
  },
  {
    id: "lead-routing",
    label: "Lead Routing",
    description: "Routes MQLs to sales based on scoring and territory.",
    trigger: "event",
    capabilityRef: "marketing.audience.segment",
    governancePolicy: "allowed",
  },
];

export const marketingRoles: RoleBinding[] = [
  {
    roleId: "marketing-manager",
    label: "Marketing Manager",
    permissions: [
      "marketing.campaign.create",
      "marketing.content.generate",
      "marketing.audience.segment",
      "marketing.email.send",
      "marketing.attribution.analyze",
    ],
    defaultViews: ["dashboard", "campaigns", "leads", "analytics", "attribution"],
  },
  {
    roleId: "content-marketer",
    label: "Content Marketer",
    permissions: ["marketing.content.generate"],
    defaultViews: ["dashboard", "content", "blog", "seo"],
  },
];
