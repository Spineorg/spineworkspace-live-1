import type { ProjectionManifest } from "../types";

export const service: ProjectionManifest = {
  id: "service",
  host: "service",
  name: "Service",
  description: "Service workspace — customer service, support operations",
  icon: "Headphones",
  color: "#10B981",
  views: [
    {
      id: "dashboard",
      label: "Dashboard",
      path: "dashboard",
      icon: "LayoutDashboard",
      kind: "dashboard",
      entity: "service_metric",
      description: "Service overview and KPIs",
    },
    {
      id: "tickets",
      label: "Tickets",
      path: "tickets",
      icon: "Ticket",
      kind: "board",
      entity: "ticket",
      description: "Support tickets and requests",
    },
    {
      id: "customers",
      label: "Customers",
      path: "customers",
      icon: "Users",
      kind: "table",
      entity: "customer",
      description: "Customer accounts and interactions",
    },
  ],
  skills: [
    {
      id: "ticket-triage",
      label: "Ticket Triage",
      capabilityRef: "twin.ticket-triage",
      description: "Automated ticket classification and routing",
    },
  ],
  agents: [
    {
      id: "service-twin",
      label: "Service Twin",
      capabilityRef: "twin.service",
      description: "Service intelligence",
    },
  ],
  workflows: [
    {
      id: "escalation-workflow",
      label: "Escalation Workflow",
      trigger: "manual",
      description: "Escalate critical issues",
    },
  ],
  contextAssembly: [],
  aiModels: [],
  capabilityRefs: ["service.*"],
  roleRules: ["service", "support", "agent", "service-manager"],
  industryRules: [],
};
