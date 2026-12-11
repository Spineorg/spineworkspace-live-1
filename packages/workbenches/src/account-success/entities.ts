import type { EntityDefinition } from "../types";

export const accountSuccessEntities: EntityDefinition[] = [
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
      { id: "renewalDate", type: "date", label: "Renewal Date" },
      { id: "csmId", type: "reference", label: "CSM" },
      { id: "tier", type: "enum", label: "Tier", enumValues: ["enterprise", "mid-market", "smb"] },
      { id: "industry", type: "string", label: "Industry" },
      { id: "segment", type: "string", label: "Segment" },
    ],
  },
  {
    type: "renewal",
    label: "Renewal",
    pluralLabel: "Renewals",
    primaryField: "accountName",
    statusField: "status",
    fields: [
      { id: "accountName", type: "string", label: "Account" },
      { id: "amount", type: "currency", label: "Amount" },
      { id: "renewalDate", type: "date", label: "Renewal Date" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["upcoming", "in-progress", "at-risk", "renewed", "churned"],
      },
      { id: "ownerId", type: "reference", label: "Owner" },
    ],
  },
  {
    type: "success-plan",
    label: "Success Plan",
    pluralLabel: "Success Plans",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Plan Name" },
      { id: "accountId", type: "reference", label: "Account" },
      { id: "status", type: "enum", label: "Status", enumValues: ["draft", "active", "completed"] },
      { id: "objectives", type: "number", label: "Objectives Count" },
    ],
  },
];
