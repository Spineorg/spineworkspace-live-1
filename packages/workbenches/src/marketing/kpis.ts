import type { KPIDefinition } from "../types";

export const marketingKPIs: KPIDefinition[] = [
  {
    id: "mql-volume",
    label: "MQL Volume",
    unit: "count",
    source: "count(lead) WHERE lead.status = mql",
    trendDirection: "up_is_good",
  },
  {
    id: "cpl",
    label: "Cost per Lead",
    unit: "currency",
    source: "campaign.spend / campaign.leads",
    trendDirection: "down_is_good",
  },
  {
    id: "mql-to-sql",
    label: "MQL to SQL Rate",
    unit: "percentage",
    source: "lead.sql / lead.mql",
    trendDirection: "up_is_good",
    thresholds: { warning: 20, critical: 10 },
  },
  {
    id: "marketing-sourced-pipeline",
    label: "Marketing Pipeline",
    unit: "currency",
    source: "deal.amount WHERE deal.source = marketing",
    trendDirection: "up_is_good",
  },
  {
    id: "campaign-roi",
    label: "Campaign ROI",
    unit: "percentage",
    source: "(campaign.revenue - campaign.spend) / campaign.spend",
    trendDirection: "up_is_good",
  },
];
