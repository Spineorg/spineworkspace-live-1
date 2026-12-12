import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const financeTwins: TwinProfile[] = [
  {
    id: "finance-twin",
    label: "Finance Twin",
    description:
      "Cash flow analysis, expense categorization, budget variance analysis, and financial forecasting.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["finance.forecast.generate"],
  },
];

export const financeWorkflows: WorkflowDefinition[] = [
  {
    id: "invoice-approval",
    label: "Invoice Approval",
    description: "Routes invoices above threshold for manager approval.",
    trigger: "event",
    capabilityRef: "finance.invoice.approve",
    governancePolicy: "approval_required",
  },
  {
    id: "expense-review",
    label: "Expense Review",
    description: "Automated expense policy compliance check.",
    trigger: "event",
    capabilityRef: "finance.expense.submit",
    governancePolicy: "allowed",
  },
];

export const financeRoles: RoleBinding[] = [
  {
    roleId: "finance-analyst",
    label: "Finance Analyst",
    permissions: ["finance.invoice.create", "finance.expense.submit", "finance.forecast.generate"],
    defaultViews: ["dashboard", "revenue", "expenses", "budgets", "analytics"],
  },
  {
    roleId: "finance-controller",
    label: "Finance Controller",
    permissions: [
      "finance.invoice.create",
      "finance.invoice.approve",
      "finance.expense.submit",
      "finance.forecast.generate",
    ],
    defaultViews: ["dashboard", "revenue", "invoices", "invoice-approvals", "compliance"],
  },
];
