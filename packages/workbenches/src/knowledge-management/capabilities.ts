import type { CapabilityRef } from "../types";

export const knowledgeManagementCapabilities: CapabilityRef[] = [
  {
    id: "km.article.create",
    label: "Create Article",
    description: "Create a new knowledge article.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "knowledge.article.create",
  },
  {
    id: "km.content.suggest",
    label: "Content Suggestions",
    description: "AI-suggested content improvements and gap analysis.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
