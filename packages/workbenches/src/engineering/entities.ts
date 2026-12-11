import type { EntityDefinition } from "../types";

export const engineeringEntities: EntityDefinition[] = [
  {
    type: "task",
    label: "Task",
    pluralLabel: "Tasks",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["backlog", "todo", "in-progress", "review", "done"],
      },
      { id: "priority", type: "enum", label: "Priority", enumValues: ["p0", "p1", "p2", "p3"] },
      { id: "assignee", type: "reference", label: "Assignee" },
      { id: "storyPoints", type: "number", label: "Story Points" },
    ],
  },
  {
    type: "bug",
    label: "Bug",
    pluralLabel: "Bugs",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "severity",
        type: "enum",
        label: "Severity",
        enumValues: ["critical", "major", "minor", "trivial"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["open", "investigating", "fix-in-progress", "resolved", "closed"],
      },
      { id: "assignee", type: "reference", label: "Assignee" },
    ],
  },
  {
    type: "incident",
    label: "Incident",
    pluralLabel: "Incidents",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "severity",
        type: "enum",
        label: "Severity",
        enumValues: ["sev1", "sev2", "sev3", "sev4"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["triggered", "acknowledged", "investigating", "resolved", "postmortem"],
      },
    ],
  },
];
