import type { ProjectionManifest } from "../types";

export const content: ProjectionManifest = {
  id: "content",
  host: "content",
  name: "Content",
  description: "Content workspace — creation, publishing, analytics",
  icon: "FileText",
  color: "#8B5CF6",
  views: [
    {
      id: "dashboard",
      label: "Dashboard",
      path: "dashboard",
      icon: "LayoutDashboard",
      kind: "dashboard",
      entity: "content_metric",
      description: "Content overview and KPIs",
    },
    {
      id: "articles",
      label: "Articles",
      path: "articles",
      icon: "FileText",
      kind: "table",
      entity: "article",
      description: "Content articles and posts",
    },
    {
      id: "calendar",
      label: "Content Calendar",
      path: "calendar",
      icon: "Calendar",
      kind: "calendar",
      entity: "content_event",
      description: "Content publishing schedule",
    },
  ],
  skills: [
    {
      id: "content-analysis",
      label: "Content Analysis",
      capabilityRef: "twin.content-analysis",
      description: "Analyze content performance and engagement",
    },
  ],
  agents: [
    {
      id: "content-twin",
      label: "Content Twin",
      capabilityRef: "twin.content",
      description: "Content intelligence",
    },
  ],
  workflows: [
    {
      id: "content-review",
      label: "Content Review",
      trigger: "manual",
      description: "Review content before publishing",
    },
  ],
  contextAssembly: [],
  aiModels: [],
  capabilityRefs: ["content.*"],
  roleRules: ["content", "writer", "editor", "marketing"],
  industryRules: [],
};
