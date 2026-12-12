import type { EntityDefinition } from "../types";

export const campaignsEntities: EntityDefinition[] = [
  {
    type: "campaign",
    label: "Campaign",
    pluralLabel: "Campaigns",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Name" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "active", "paused", "completed"],
      },
      { id: "channel", type: "string", label: "Channel" },
      { id: "budget", type: "currency", label: "Budget" },
    ],
  },
];
