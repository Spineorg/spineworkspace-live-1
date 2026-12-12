import type { ProjectionManifest } from "../types";

export const productengineering: ProjectionManifest = {
  id: "productengineering",
  host: "productengineering",
  name: "Product Engineering",
  description:
    "Product Engineering workspace — roadmap, features, sprints, deployments, code reviews",
  icon: "Code",
  color: "#6366F1",
  views: [
    {
      id: "dashboard",
      label: "Dashboard",
      path: "dashboard",
      icon: "LayoutDashboard",
      kind: "dashboard",
      entity: "engineering_metric",
      description: "Product Engineering overview and KPIs",
    },
    {
      id: "roadmap",
      label: "Roadmap",
      path: "roadmap",
      icon: "Map",
      kind: "board",
      entity: "feature",
      description: "Product roadmap",
    },
    {
      id: "features",
      label: "Features",
      path: "features",
      icon: "Layers",
      kind: "table",
      entity: "feature",
      description: "Feature tracking",
    },
    {
      id: "sprints",
      label: "Sprints",
      path: "sprints",
      icon: "Zap",
      kind: "board",
      entity: "sprint",
      description: "Sprint planning and progress",
    },
    {
      id: "deployments",
      label: "Deployments",
      path: "deployments",
      icon: "Rocket",
      kind: "table",
      entity: "deployment",
      description: "Deployment tracking",
    },
    {
      id: "code-reviews",
      label: "Code Reviews",
      path: "code-reviews",
      icon: "GitPullRequest",
      kind: "board",
      entity: "code_review",
      description: "Code review queue",
    },
  ],
  skills: [
    {
      id: "roadmap-analysis",
      label: "Roadmap Analysis",
      capabilityRef: "twin.roadmap-analysis",
      description: "Analyze roadmap priorities and dependencies",
    },
  ],
  agents: [
    {
      id: "product-twin",
      label: "Product Twin",
      capabilityRef: "twin.product",
      description: "Product intelligence",
    },
  ],
  workflows: [
    {
      id: "release-checklist",
      label: "Release Checklist",
      trigger: "manual",
      description: "Pre-release checklist",
    },
  ],
  capabilityRefs: ["product.*", "feature.*", "release.*", "engineering.*", "sprint.*"],
  roleRules: ["product-manager", "product-owner", "product-leader", "engineer", "tech-lead"],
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
