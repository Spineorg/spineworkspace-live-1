import type { KPIDefinition } from "../types";

export const bookOfRecordsKPIs: KPIDefinition[] = [
  {
    id: "decision-count",
    label: "Decisions Recorded",
    unit: "count",
    source: "count(decision) WHERE period = current_quarter",
    trendDirection: "up_is_good",
  },
  {
    id: "audit-coverage",
    label: "Audit Coverage",
    unit: "percentage",
    source: "entity.audited / entity.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 90, critical: 75 },
  },
  {
    id: "reconciliation-rate",
    label: "Reconciliation Rate",
    unit: "percentage",
    source: "entity.reconciled / entity.total",
    trendDirection: "up_is_good",
  },
];
