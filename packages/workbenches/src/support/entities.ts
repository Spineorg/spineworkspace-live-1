import type { EntityDefinition } from "../types";

export const supportEntities: EntityDefinition[] = [
  {
    type: "ticket",
    label: "Ticket",
    pluralLabel: "Tickets",
    primaryField: "subject",
    statusField: "status",
    ownerField: "agentId",
    fields: [
      { id: "subject", type: "string", label: "Subject" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["new", "open", "pending", "resolved", "closed"],
      },
      {
        id: "priority",
        type: "enum",
        label: "Priority",
        enumValues: ["urgent", "high", "medium", "low"],
      },
      { id: "agentId", type: "reference", label: "Agent" },
      { id: "customerId", type: "reference", label: "Customer" },
      { id: "slaBreached", type: "boolean", label: "SLA Breached" },
    ],
  },
];
