import type { EntityDefinition } from "../types";

export const revopsEntities: EntityDefinition[] = [
  {
    type: "territory",
    label: "Territory",
    pluralLabel: "Territories",
    primaryField: "name",
    fields: [
      { id: "name", type: "string", label: "Territory Name" },
      { id: "region", type: "string", label: "Region" },
      { id: "assignedReps", type: "number", label: "Assigned Reps" },
      { id: "totalPipeline", type: "currency", label: "Pipeline" },
    ],
  },
  {
    type: "quota",
    label: "Quota",
    pluralLabel: "Quotas",
    primaryField: "repName",
    fields: [
      { id: "repName", type: "string", label: "Rep" },
      { id: "target", type: "currency", label: "Target" },
      { id: "attainment", type: "number", label: "Attainment" },
      { id: "period", type: "string", label: "Period" },
    ],
  },
];
