import type { ProjectionManifest } from "../types";

export const legal: ProjectionManifest = {
  id: "legal",
  host: "legal",
  name: "Legal",
  description: "Legal workspace — contracts, compliance, risk, regulatory",
  icon: "Scale",
  color: "#6366f1",
  views: [
    {
      id: "dashboard",
      label: "Dashboard",
      path: "dashboard",
      icon: "LayoutDashboard",
      kind: "dashboard",
      entity: "contract",
      description: "Legal overview and KPIs",
    },
    {
      id: "contracts",
      label: "Contracts",
      path: "contracts",
      icon: "FileText",
      kind: "table",
      entity: "contract",
      description: "Contract management",
    },
    {
      id: "compliance",
      label: "Compliance",
      path: "compliance",
      icon: "Shield",
      kind: "table",
      entity: "compliance",
      description: "Compliance tracking",
    },
    {
      id: "risk",
      label: "Risk",
      path: "risk",
      icon: "AlertTriangle",
      kind: "table",
      entity: "risk",
      description: "Risk assessment and mitigation",
    },
    {
      id: "regulatory",
      label: "Regulatory",
      path: "regulatory",
      icon: "BookOpen",
      kind: "table",
      entity: "regulation",
      description: "Regulatory requirements",
    },
  ],
  skills: [
    {
      id: "contract-analysis",
      label: "Contract Analysis",
      capabilityRef: "twin.contract-analysis",
      description: "Analyze contract terms and risks",
    },
  ],
  agents: [
    {
      id: "legal-twin",
      label: "Legal Twin",
      capabilityRef: "twin.legal",
      description: "Legal intelligence",
    },
  ],
  workflows: [
    {
      id: "compliance-check",
      label: "Compliance Check",
      trigger: "schedule",
      description: "Monthly compliance review",
    },
  ],
  capabilityRefs: ["legal.*", "contract.*", "compliance.*"],
  roleRules: ["legal", "compliance", "general-counsel"],
  industryRules: [],
  contextAssembly: [
    {
      id: "domain-context",
      label: "Domain Context",
      sources: ["spine", "connectors", "memory"],
      description: "Domain-specific context assembly",
    },
  ],
  aiModels: [
    {
      id: "domain-assistant",
      label: "Domain Assistant",
      routeProfile: "reasoning-standard",
      purpose: "Domain-specific AI assistance",
      description: "AI model for domain-specific tasks",
    },
  ],
};
