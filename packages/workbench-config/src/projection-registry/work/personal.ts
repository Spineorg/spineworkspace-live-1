import type { ProjectionManifest } from "../types";

export const personal: ProjectionManifest = {
  id: "personal",
  host: "personal",
  name: "Personal",
  description: "Personal workspace — notes, tasks, calendar, contacts",
  icon: "User",
  color: "#6366F1",
  views: [
    {
      id: "dashboard",
      label: "Dashboard",
      path: "dashboard",
      icon: "LayoutDashboard",
      kind: "dashboard",
      entity: "personal_metric",
      description: "Personal overview and KPIs",
    },
    {
      id: "tasks",
      label: "Tasks",
      path: "tasks",
      icon: "CheckSquare",
      kind: "board",
      entity: "task",
      description: "Personal tasks and to-dos",
    },
    {
      id: "notes",
      label: "Notes",
      path: "notes",
      icon: "StickyNote",
      kind: "canvas",
      entity: "note",
      description: "Personal notes and documents",
    },
  ],
  skills: [
    {
      id: "task-management",
      label: "Task Management",
      capabilityRef: "twin.task-management",
      description: "Personal task prioritization and scheduling",
    },
  ],
  agents: [
    {
      id: "personal-twin",
      label: "Personal Twin",
      capabilityRef: "twin.personal",
      description: "Personal productivity intelligence",
    },
  ],
  workflows: [
    {
      id: "daily-planning",
      label: "Daily Planning",
      trigger: "schedule",
      description: "Plan daily tasks and priorities",
    },
  ],
  contextAssembly: [],
  aiModels: [],
  capabilityRefs: ["personal.*"],
  roleRules: ["personal", "member", "individual", "employee"],
  industryRules: [],
};
