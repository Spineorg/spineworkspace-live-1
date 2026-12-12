import type { KPIDefinition } from "../types";

export const brandstoreKPIs: KPIDefinition[] = [
  {
    id: "asset-utilization",
    label: "Asset Utilization",
    unit: "percentage",
    source: "asset.usedInLast30Days / asset.total",
    trendDirection: "up_is_good",
  },
  {
    id: "brand-compliance",
    label: "Brand Compliance",
    unit: "percentage",
    source: "content.compliant / content.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 90, critical: 75 },
  },
];
