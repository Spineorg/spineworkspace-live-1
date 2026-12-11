import type { KPIDefinition } from "../types";

export const salesKPIs: KPIDefinition[] = [
  {
    id: "open-pipeline",
    label: "Open Pipeline",
    unit: "currency",
    source: "deal.amount WHERE deal.stage NOT IN (closed-won, closed-lost)",
    trendDirection: "up_is_good",
  },
  {
    id: "win-rate",
    label: "Win Rate",
    unit: "percentage",
    source: "deal.closed-won / (deal.closed-won + deal.closed-lost)",
    trendDirection: "up_is_good",
    thresholds: { warning: 25, critical: 15 },
  },
  {
    id: "avg-deal-cycle",
    label: "Avg Deal Cycle",
    unit: "duration",
    format: "days",
    source: "avg(deal.closedDate - deal.createdDate) WHERE deal.stage = closed-won",
    trendDirection: "down_is_good",
  },
  {
    id: "pipeline-velocity",
    label: "Pipeline Velocity",
    unit: "currency",
    format: "per_week",
    source: "(deal.count * deal.avgAmount * deal.winRate) / deal.avgCycleDays",
    trendDirection: "up_is_good",
  },
  {
    id: "activity-score",
    label: "Activity Score",
    unit: "ratio",
    format: "out_of_10",
    source: "composite(activity.calls, activity.emails, activity.meetings)",
    trendDirection: "up_is_good",
    thresholds: { warning: 5, critical: 3 },
  },
  {
    id: "quota-attainment",
    label: "Quota Attainment",
    unit: "percentage",
    source: "deal.closed-won.amount / target.quota",
    trendDirection: "up_is_good",
    thresholds: { warning: 70, critical: 50 },
  },
];
