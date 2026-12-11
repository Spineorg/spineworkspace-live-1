import type { EntityDefinition } from "../types";

export const bookOfRecordsEntities: EntityDefinition[] = [
  {
    type: "decision-record",
    label: "Decision Record",
    pluralLabel: "Decision Records",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["proposed", "accepted", "superseded", "deprecated"],
      },
      { id: "date", type: "date", label: "Date" },
      { id: "impact", type: "string", label: "Impact" },
    ],
  },
  {
    type: "audit-event",
    label: "Audit Event",
    pluralLabel: "Audit Events",
    primaryField: "description",
    fields: [
      { id: "description", type: "string", label: "Description" },
      { id: "actor", type: "reference", label: "Actor" },
      { id: "timestamp", type: "date", label: "Timestamp" },
      { id: "entityRef", type: "string", label: "Entity Reference" },
    ],
  },
];
