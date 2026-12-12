import type { KPIDefinition } from "../types";

export const financeKPIs: KPIDefinition[] = [
  {
    id: "monthly-revenue",
    label: "Monthly Revenue",
    unit: "currency",
    source: "sum(revenue) WHERE period = current_month",
    trendDirection: "up_is_good",
  },
  {
    id: "burn-rate",
    label: "Burn Rate",
    unit: "currency",
    format: "per_month",
    source: "sum(expense) WHERE period = current_month",
    trendDirection: "down_is_good",
  },
  {
    id: "runway",
    label: "Runway",
    unit: "duration",
    format: "months",
    source: "cash.balance / expense.monthly_avg",
    trendDirection: "up_is_good",
    thresholds: { warning: 12, critical: 6 },
  },
  {
    id: "ar-aging",
    label: "AR Aging",
    unit: "currency",
    source: "sum(invoice.amount) WHERE invoice.status = overdue",
    trendDirection: "down_is_good",
  },
];
