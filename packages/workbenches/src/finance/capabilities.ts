import type { CapabilityRef } from "../types";

export const financeCapabilities: CapabilityRef[] = [
  {
    id: "finance.invoice.create",
    label: "Create Invoice",
    description: "Create a new invoice.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "accounting.invoice.create",
  },
  {
    id: "finance.invoice.approve",
    label: "Approve Invoice",
    description: "Approve an invoice for payment.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "accounting.invoice.approve",
  },
  {
    id: "finance.expense.submit",
    label: "Submit Expense",
    description: "Submit an expense report.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "accounting.expense.create",
  },
  {
    id: "finance.forecast.generate",
    label: "Generate Forecast",
    description: "AI-assisted financial forecasting.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
