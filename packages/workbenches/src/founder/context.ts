import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const founderTwins: TwinProfile[] = [
  {
    id: "founder-twin",
    label: "Founder Twin",
    description:
      "Executive briefing, strategic analysis, board prep, and company-wide performance insights.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["founder.brief.generate", "founder.board-deck.prepare"],
  },
];

export const founderWorkflows: WorkflowDefinition[] = [];

export const founderRoles: RoleBinding[] = [
  {
    roleId: "founder",
    label: "Founder / CEO",
    permissions: [
      "founder.brief.generate",
      "founder.decision.record",
      "founder.board-deck.prepare",
    ],
    defaultViews: ["dashboard", "cockpit", "strategic-planning", "key-decisions", "analytics"],
  },
];
