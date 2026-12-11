import type { EntityDefinition } from "../types";

export const opsEntities: EntityDefinition[] = [
  {
    type: "system",
    label: "System",
    pluralLabel: "Systems",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "System Name" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["operational", "degraded", "down", "maintenance"],
      },
      {
        id: "type",
        type: "enum",
        label: "Type",
        enumValues: ["server", "service", "database", "network", "application"],
      },
      { id: "uptime", type: "number", label: "Uptime" },
    ],
  },
  {
    type: "device",
    label: "Device",
    pluralLabel: "Devices",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Device Name" },
      {
        id: "type",
        type: "enum",
        label: "Type",
        enumValues: ["laptop", "desktop", "mobile", "server", "network"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["active", "inactive", "retired", "lost"],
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
        enumValues: ["critical", "high", "medium", "low"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["open", "investigating", "mitigated", "resolved"],
      },
    ],
  },
];
