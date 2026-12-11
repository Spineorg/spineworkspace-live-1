import type { EntityDefinition } from "../types";

export const businessIntelligenceEntities: EntityDefinition[] = [
  {
    type: "report",
    label: "Report",
    pluralLabel: "Reports",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Report Name" },
      { id: "type", type: "enum", label: "Type", enumValues: ["dashboard", "scheduled", "ad-hoc"] },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "published", "archived"],
      },
      { id: "lastRun", type: "date", label: "Last Run" },
    ],
  },
];
