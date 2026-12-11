import type { KPIDefinition } from "../types";

export const founderKPIs: KPIDefinition[] = [
  {
    id: "company-revenue",
    label: "Company Revenue",
    unit: "currency",
    source: "sum(revenue) WHERE period = current_month",
    trendDirection: "up_is_good",
  },
  {
    id: "team-headcount",
    label: "Team Headcount",
    unit: "count",
    source: "count(employee) WHERE employee.status = active",
    trendDirection: "neutral",
  },
  {
    id: "burn-multiple",
    label: "Burn Multiple",
    unit: "ratio",
    source: "expense.monthly / revenue.net_new_arr",
    trendDirection: "down_is_good",
    thresholds: { warning: 2, critical: 3 },
  },
  {
    id: "nps",
    label: "NPS",
    unit: "ratio",
    source: "survey.promoters - survey.detractors",
    trendDirection: "up_is_good",
    thresholds: { warning: 30, critical: 0 },
  },
];
