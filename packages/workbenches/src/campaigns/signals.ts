import type { SignalDefinition } from "../types";

export const campaignsSignals: SignalDefinition[] = [
  {
    id: "campaign-stall",
    label: "Campaign Stalled",
    severity: "medium",
    source: "campaign.status = active AND campaign.lastActivity > 3 days",
    description: "Active campaign with no recent activity.",
  },
];
