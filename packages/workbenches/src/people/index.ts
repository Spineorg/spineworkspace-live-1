import type { DomainWorkbenchDefinition } from "../types";

/**
 * People & Talent (D11) — the thirteenth-domain gap. The other ten domains had definitions in this package;
 * People, Legal and Platform & Administration did not, so a Workbench could not be rendered for them from the
 * registry. These are declarative contracts, not screens.
 */
export const peopleWorkbench: DomainWorkbenchDefinition = {
  manifest: {
    id: "people",
    title: "People & Talent Workbench",
    subdomain: "people.spineworkspace.com",
    icon: "users",
    color: { hex: "#8B5CF6", cssVar: "--iw-people" },
    canonicalDepartmentKey: "PEOPLE",
    description: "Hiring pipeline, headcount, onboarding, performance cycles and retention risk.",
  },
  views: [
    {
      id: "people-overview",
      label: "People Overview",
      path: "/overview",
      kind: "dashboard",
      entity: "employee",
      description: "Headcount, open roles, attrition risk and cycle progress for the department.",
      componentRef: "people.overview",
      componentExport: "PeopleOverview",
      importPath: "@spineworkspace/workbenches/people",
      requiredPermissions: ["people.read"],
    },
    {
      id: "people-roster",
      label: "Team Roster",
      path: "/roster",
      kind: "table",
      entity: "employee",
      description: "Everyone in scope with role, manager, start date and current performance cycle.",
      componentRef: "people.roster",
      componentExport: "PeopleRoster",
      importPath: "@spineworkspace/workbenches/people",
      requiredPermissions: ["people.read"],
    },
  ],
  entities: [
    {
      type: "employee",
      label: "Employee",
      pluralLabel: "Employees",
      primaryField: "full_name",
      statusField: "status",
      ownerField: "manager_id",
      fields: [
        { id: "full_name", label: "Name", type: "string" },
        { id: "role", label: "Role", type: "string" },
        { id: "manager_id", label: "Manager", type: "reference", referenceEntity: "employee" },
        { id: "start_date", label: "Start date", type: "date" },
        { id: "status", label: "Status", type: "enum", enumValues: ["active", "on_leave", "departed"] },
      ],
    },
    {
      type: "requisition",
      label: "Open Role",
      pluralLabel: "Open Roles",
      primaryField: "title",
      statusField: "stage",
      ownerField: "hiring_manager_id",
      fields: [
        { id: "title", label: "Role", type: "string" },
        { id: "stage", label: "Stage", type: "enum", enumValues: ["open", "interviewing", "offer", "closed"] },
        { id: "hiring_manager_id", label: "Hiring manager", type: "reference", referenceEntity: "employee" },
        { id: "target_start", label: "Target start", type: "date" },
      ],
    },
  ],
  kpis: [
    { id: "headcount", label: "Headcount", unit: "count", source: "hr.employee", trendDirection: "neutral" },
    { id: "open_roles", label: "Open roles", unit: "count", source: "hr.requisition", trendDirection: "down_is_good" },
    { id: "attrition_risk", label: "Attrition risk", unit: "percentage", source: "hr.employee", trendDirection: "down_is_good" },
  ],
  signals: [
    {
      id: "people.attrition_risk",
      label: "Retention risk rising",
      severity: "high",
      source: "hr.employee",
      description: "A team's retention indicators moved against the last cycle.",
      autoTriage: true,
    },
  ],
  capabilities: [
    {
      id: "people.requisition.create",
      label: "Open a role",
      description: "Creates a requisition in the HR system of record.",
      plane: "tool",
      governancePolicy: "approval_required",
    },
  ],
  roles: [
    { roleId: "people-lead", label: "People lead", permissions: ["people.read", "people.write"], defaultViews: ["people-overview", "people-roster"] },
    { roleId: "manager", label: "Manager", permissions: ["people.read"], defaultViews: ["people-roster"] },
  ],
  twins: [
    {
      id: "people-twin",
      label: "People Twin",
      description: "Answers headcount and retention questions from permitted HR context only.",
      model: "governed-router",
      autonomy: "supervised",
      skills: ["people.headcount.summary", "people.retention.explain"],
    },
  ],
  workflows: [
    {
      id: "people.onboarding",
      label: "Onboarding checklist",
      description: "Creates the first-week work items when an employee's start date is confirmed.",
      trigger: "event",
      capabilityRef: "people.requisition.create",
      governancePolicy: "allowed",
    },
  ],
};
