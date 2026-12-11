import type { CapabilityRef } from "../types";

export const supportCapabilities: CapabilityRef[] = [
  {
    id: "support.ticket.create",
    label: "Create Ticket",
    description: "Create a new support ticket.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "helpdesk.ticket.create",
  },
  {
    id: "support.ticket.respond",
    label: "Respond to Ticket",
    description: "Draft and send ticket response.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "helpdesk.ticket.reply",
  },
  {
    id: "support.ticket.escalate",
    label: "Escalate Ticket",
    description: "Escalate a ticket to higher tier.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "helpdesk.ticket.escalate",
  },
  {
    id: "support.response.draft",
    label: "Draft Response",
    description: "AI-drafted response based on context and knowledge base.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "support.knowledge.search",
    label: "Knowledge Search",
    description: "Search knowledge base for relevant articles.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
