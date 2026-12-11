import type { EntityDefinition } from "../types";

export const founderEntities: EntityDefinition[] = [
  {
    type: "decision",
    label: "Decision",
    pluralLabel: "Decisions",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Decision" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["proposed", "decided", "implemented", "revisited"],
      },
      {
        id: "impact",
        type: "enum",
        label: "Impact",
        enumValues: ["low", "medium", "high", "critical"],
      },
      { id: "date", type: "date", label: "Date" },
    ],
  },
  {
    type: "initiative",
    label: "Initiative",
    pluralLabel: "Initiatives",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Initiative" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["planned", "in-progress", "completed", "cancelled"],
      },
      { id: "owner", type: "reference", label: "Owner" },
    ],
  },
];
