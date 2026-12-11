import type { EntityDefinition } from "../types";

export const technicalAccountSuccessEntities: EntityDefinition[] = [
  {
    type: "implementation",
    label: "Implementation",
    pluralLabel: "Implementations",
    primaryField: "name",
    statusField: "phase",
    fields: [
      { id: "name", type: "string", label: "Project Name" },
      { id: "accountId", type: "reference", label: "Account" },
      {
        id: "phase",
        type: "enum",
        label: "Phase",
        enumValues: ["discovery", "design", "build", "test", "deploy", "optimize"],
      },
      {
        id: "health",
        type: "enum",
        label: "Health",
        enumValues: ["on-track", "at-risk", "blocked"],
      },
    ],
  },
];
