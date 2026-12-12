import type { EntityDefinition } from "../types";

export const financeEntities: EntityDefinition[] = [
  {
    type: "invoice",
    label: "Invoice",
    pluralLabel: "Invoices",
    primaryField: "number",
    statusField: "status",
    fields: [
      { id: "number", type: "string", label: "Invoice #" },
      { id: "amount", type: "currency", label: "Amount" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "sent", "paid", "overdue", "void"],
      },
      { id: "dueDate", type: "date", label: "Due Date" },
      { id: "customerId", type: "reference", label: "Customer" },
    ],
  },
  {
    type: "expense",
    label: "Expense",
    pluralLabel: "Expenses",
    primaryField: "description",
    statusField: "status",
    fields: [
      { id: "description", type: "string", label: "Description" },
      { id: "amount", type: "currency", label: "Amount" },
      { id: "category", type: "string", label: "Category" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["pending", "approved", "rejected", "paid"],
      },
    ],
  },
];
