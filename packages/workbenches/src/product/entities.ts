import type { EntityDefinition } from "../types";

export const productEntities: EntityDefinition[] = [
  {
    type: "feature",
    label: "Feature",
    pluralLabel: "Features",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Feature Name" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["backlog", "planned", "in-progress", "shipped", "deprecated"],
      },
      { id: "priority", type: "enum", label: "Priority", enumValues: ["p0", "p1", "p2", "p3"] },
      { id: "owner", type: "reference", label: "PM Owner" },
    ],
  },
  {
    type: "feedback",
    label: "Feedback",
    pluralLabel: "Feedback",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "type",
        type: "enum",
        label: "Type",
        enumValues: ["feature-request", "bug", "improvement", "question"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["new", "triaged", "planned", "shipped", "wont-do"],
      },
      { id: "votes", type: "number", label: "Votes" },
    ],
  },
];
