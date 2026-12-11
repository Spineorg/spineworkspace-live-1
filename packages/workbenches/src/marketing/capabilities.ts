import type { CapabilityRef } from "../types";

export const marketingCapabilities: CapabilityRef[] = [
  {
    id: "marketing.campaign.create",
    label: "Create Campaign",
    description: "Create a new marketing campaign.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "marketing-automation.campaign.create",
  },
  {
    id: "marketing.content.generate",
    label: "Generate Content",
    description: "AI-assisted content creation and optimization.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "marketing.audience.segment",
    label: "Segment Audience",
    description: "Create audience segments for targeting.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "marketing.email.send",
    label: "Send Email",
    description: "Send marketing email campaign.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "marketing-automation.email.send",
  },
  {
    id: "marketing.attribution.analyze",
    label: "Attribution Analysis",
    description: "Multi-touch attribution modeling.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
