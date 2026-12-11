import type { CapabilityRef } from "../types";

export const campaignsCapabilities: CapabilityRef[] = [
  {
    id: "campaigns.create",
    label: "Create Campaign",
    description: "Create a new campaign.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "marketing-automation.campaign.create",
  },
  {
    id: "campaigns.optimize",
    label: "Optimize Campaign",
    description: "AI-assisted campaign optimization.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
