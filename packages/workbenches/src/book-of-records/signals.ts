import type { SignalDefinition } from "../types";

export const bookOfRecordsSignals: SignalDefinition[] = [
  {
    id: "unreconciled-entity",
    label: "Unreconciled Entity",
    severity: "medium",
    source: "entity.lastReconciled > 30 days",
    description: "Entity not reconciled in 30+ days.",
  },
  {
    id: "audit-gap",
    label: "Audit Gap",
    severity: "high",
    source: "entity.auditEvents = 0 AND entity.age > 7 days",
    description: "Entity has no audit trail.",
    autoTriage: true,
  },
];
