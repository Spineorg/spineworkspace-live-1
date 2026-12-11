import type { SignalDefinition } from "../types";

export const financeSignals: SignalDefinition[] = [
  {
    id: "overdue-invoice",
    label: "Overdue Invoice",
    severity: "high",
    source: "invoice.status = overdue AND invoice.daysPastDue > 30",
    description: "Invoice more than 30 days overdue.",
    autoTriage: true,
  },
  {
    id: "budget-exceeded",
    label: "Budget Exceeded",
    severity: "critical",
    source: "expense.ytd > budget.annual",
    description: "Annual budget exceeded.",
    autoTriage: true,
  },
  {
    id: "cash-flow-risk",
    label: "Cash Flow Risk",
    severity: "critical",
    source: "cash.projectedBalance < 0 WITHIN 90 days",
    description: "Projected negative cash balance within 90 days.",
    autoTriage: true,
  },
];
