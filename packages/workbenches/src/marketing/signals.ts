import type { SignalDefinition } from "../types";

export const marketingSignals: SignalDefinition[] = [
  {
    id: "campaign-underperform",
    label: "Campaign Underperforming",
    severity: "high",
    source: "campaign.leads < campaign.target * 0.5 AND campaign.status = active",
    description: "Active campaign generating less than 50% of target leads.",
    autoTriage: true,
  },
  {
    id: "budget-overrun",
    label: "Budget Overrun",
    severity: "medium",
    source: "campaign.spend > campaign.budget * 0.9 AND campaign.completion < 70%",
    description: "Campaign approaching budget limit with low completion.",
  },
  {
    id: "lead-spike",
    label: "Lead Spike",
    severity: "info",
    source: "lead.daily > lead.avg_daily * 3",
    description: "Unusual spike in lead generation.",
  },
];
