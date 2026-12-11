import type { ProjectionManifest } from "../types";

export const humanresources: ProjectionManifest = {
  id: "humanresources",
  host: "humanresources",
  name: "Human Resources",
  description: "HR workspace — employees, payroll, benefits, recruiting",
  icon: "Users",
  color: "#EC4899",
  views: [
    {
      id: "dashboard",
      label: "Dashboard",
      path: "dashboard",
      icon: "LayoutDashboard",
      kind: "dashboard",
      entity: "hr_metric",
      description: "HR overview and KPIs",
    },
    {
      id: "employees",
      label: "Employees",
      path: "employees",
      icon: "Users",
      kind: "table",
      entity: "employee",
      description: "Employee directory and profiles",
    },
    {
      id: "positions",
      label: "Open Positions",
      path: "positions",
      icon: "Briefcase",
      kind: "board",
      entity: "position",
      description: "Job postings and applications",
    },
  ],
  skills: [
    {
      id: "employee-onboarding",
      label: "Employee Onboarding",
      capabilityRef: "twin.onboarding",
      description: "Streamline employee onboarding process",
    },
  ],
  agents: [
    {
      id: "hr-twin",
      label: "HR Twin",
      capabilityRef: "twin.hr",
      description: "HR intelligence",
    },
  ],
  workflows: [
    {
      id: "hiring-workflow",
      label: "Hiring Workflow",
      trigger: "manual",
      description: "Manage hiring pipeline",
    },
  ],
  contextAssembly: [],
  aiModels: [],
  capabilityRefs: ["hr.*"],
  roleRules: ["humanresources", "hr", "recruiter", "people-ops", "hr-manager"],
  industryRules: [],
};
