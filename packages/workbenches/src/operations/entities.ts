import type { EntityDefinition } from "../types";

export const operationsEntities: EntityDefinition[] = [
  {
    type: "workflow",
    label: "Workflow",
    pluralLabel: "Workflows",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Workflow Name" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["active", "paused", "draft", "archived"],
      },
      { id: "trigger", type: "string", label: "Trigger" },
      { id: "runs", type: "number", label: "Total Runs" },
    ],
  },
  {
    type: "process",
    label: "Process",
    pluralLabel: "Processes",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Process Name" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["operational", "degraded", "down"],
      },
      { id: "owner", type: "reference", label: "Owner" },
    ],
  },
];
