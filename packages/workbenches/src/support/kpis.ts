import type { KPIDefinition } from "../types";

export const supportKPIs: KPIDefinition[] = [
  {
    id: "open-tickets",
    label: "Open Tickets",
    unit: "count",
    source: "count(ticket) WHERE ticket.status IN (new, open, pending)",
    trendDirection: "down_is_good",
  },
  {
    id: "first-response-time",
    label: "First Response Time",
    unit: "duration",
    format: "hours",
    source: "avg(ticket.firstResponseAt - ticket.createdAt)",
    trendDirection: "down_is_good",
  },
  {
    id: "resolution-time",
    label: "Resolution Time",
    unit: "duration",
    format: "hours",
    source: "avg(ticket.resolvedAt - ticket.createdAt)",
    trendDirection: "down_is_good",
  },
  {
    id: "csat",
    label: "CSAT",
    unit: "percentage",
    source: "survey.satisfied / survey.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 85, critical: 70 },
  },
  {
    id: "sla-compliance",
    label: "SLA Compliance",
    unit: "percentage",
    source: "ticket.slaCompliant / ticket.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 95, critical: 90 },
  },
];
