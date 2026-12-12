import type { SignalDefinition } from "../types";

export const supportSignals: SignalDefinition[] = [
  {
    id: "sla-breach",
    label: "SLA Breach",
    severity: "critical",
    source: "ticket.slaBreached = true AND ticket.status NOT IN (resolved, closed)",
    description: "Ticket has breached SLA.",
    autoTriage: true,
  },
  {
    id: "ticket-backlog",
    label: "Ticket Backlog Growing",
    severity: "high",
    source: "ticket.openCount > ticket.openCount.avg * 1.5",
    description: "Ticket backlog significantly above average.",
    autoTriage: true,
  },
  {
    id: "csat-drop",
    label: "CSAT Drop",
    severity: "high",
    source: "survey.csat.weekly < survey.csat.avg - 10",
    description: "Customer satisfaction score dropped significantly.",
    autoTriage: true,
  },
];
