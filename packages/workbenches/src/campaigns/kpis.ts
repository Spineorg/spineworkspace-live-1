import type { KPIDefinition } from "../types";

export const campaignsKPIs: KPIDefinition[] = [
  {
    id: "active-campaigns",
    label: "Active Campaigns",
    unit: "count",
    source: "count(campaign) WHERE campaign.status = active",
    trendDirection: "up_is_good",
  },
  {
    id: "conversion-rate",
    label: "Conversion Rate",
    unit: "percentage",
    source: "campaign.conversions / campaign.impressions",
    trendDirection: "up_is_good",
  },
  {
    id: "campaign-spend",
    label: "Campaign Spend",
    unit: "currency",
    source: "sum(campaign.spend)",
    trendDirection: "neutral",
  },
];
