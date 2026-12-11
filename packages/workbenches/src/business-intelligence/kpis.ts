import type { KPIDefinition } from "../types";

export const businessIntelligenceKPIs: KPIDefinition[] = [
  {
    id: "data-freshness",
    label: "Data Freshness",
    unit: "duration",
    format: "hours",
    source: "max(data-source.lastSyncAge)",
    trendDirection: "down_is_good",
  },
  {
    id: "report-usage",
    label: "Report Usage",
    unit: "count",
    source: "sum(report.views) WHERE period = current_week",
    trendDirection: "up_is_good",
  },
  {
    id: "data-quality-score",
    label: "Data Quality Score",
    unit: "percentage",
    source: "data.valid / data.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 95, critical: 85 },
  },
];
