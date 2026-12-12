import type { EntityDefinition } from "../types";

export const csEntities: EntityDefinition[] = [
  {
    type: "account",
    label: "Account",
    pluralLabel: "Accounts",
    primaryField: "name",
    statusField: "healthScore",
    ownerField: "csmId",
    fields: [
      { id: "name", type: "string", label: "Account Name" },
      { id: "healthScore", type: "number", label: "Health Score" },
      { id: "arr", type: "currency", label: "ARR" },
      { id: "csmId", type: "reference", label: "CSM" },
    ],
  },
];
