// packages/spine-schema/src/workbenches.ts

import { BOOK_OF_RECORDS_WORKBENCH } from "./book-of-records.js";

export type WorkbenchId =
  | "founder"
  | "sales"
  | "customer_success"
  | "marketing"
  | "finance"
  | "engineering"
  | "operations"
  | "personal"
  | "book-of-records";

export interface WorkbenchCapability {
  id: string;
}

export interface WorkbenchContinuity {
  conversations?: boolean;
  meetings?: boolean;
}

export interface WorkbenchWidget {
  id: string;
  type?: string;
}

export interface WorkbenchDefinition {
  workbench: WorkbenchId;
  entities: string[];
  capabilities: WorkbenchCapability[];
  continuity?: WorkbenchContinuity;
  widgets?: WorkbenchWidget[];
}

export const WORKBENCH_DEFINITIONS: WorkbenchDefinition[] = [
  {
    workbench: "founder",
    entities: [
      "Organization",
      "Project",
      "Objective",
      "Outcome",
      "Knowledge",
      "Decision",
      "Signal",
    ],
    capabilities: [
      { id: "overview.read" },
      { id: "executive-signals.read" },
      { id: "strategy.update" },
    ],
    continuity: { conversations: true },
    widgets: [{ id: "revenue" }, { id: "growth" }, { id: "risk" }, { id: "strategy" }],
  },
  {
    workbench: "sales",
    entities: ["Organization", "Person", "Project", "Outcome", "Signal", "Conversation", "Asset"],
    capabilities: [{ id: "qualify-lead" }, { id: "create-opportunity" }, { id: "send_email" }],
    continuity: { conversations: true, meetings: true },
    widgets: [{ id: "pipeline" }, { id: "forecast" }, { id: "activities" }],
  },
  {
    workbench: "customer_success",
    entities: ["Organization", "Person", "Outcome", "Signal", "Conversation", "Knowledge"],
    capabilities: [{ id: "renewal.read" }, { id: "adoption.read" }, { id: "health.update" }],
    continuity: { conversations: true, meetings: true },
    widgets: [{ id: "health" }, { id: "renewal" }, { id: "adoption" }],
  },
  {
    workbench: "marketing",
    entities: ["Organization", "Project", "Campaign", "Outcome", "Knowledge", "Signal"],
    capabilities: [
      { id: "campaign.create" },
      { id: "attribution.read" },
      { id: "content.publish" },
    ],
    continuity: { conversations: true },
    widgets: [{ id: "campaigns" }, { id: "attribution" }, { id: "content" }],
  },
  {
    workbench: "finance",
    entities: ["Organization", "Outcome", "Decision", "Policy", "Asset", "Knowledge"],
    capabilities: [{ id: "invoice.read" }, { id: "arr.read" }, { id: "collection.action" }],
    continuity: { conversations: true },
    widgets: [{ id: "invoices" }, { id: "arr" }, { id: "collections" }],
  },
  {
    workbench: "engineering",
    entities: ["Project", "Process", "Decision", "Outcome", "Signal", "Knowledge", "Asset"],
    capabilities: [{ id: "incident.create" }, { id: "deployment.read" }, { id: "repository.read" }],
    continuity: { conversations: true },
    widgets: [{ id: "incidents" }, { id: "deployments" }, { id: "repositories" }],
  },
  {
    workbench: "operations",
    entities: ["Organization", "Process", "Policy", "Decision", "Team", "Asset", "Knowledge"],
    capabilities: [{ id: "process.run" }, { id: "compliance.read" }, { id: "vendor.manage" }],
    continuity: { conversations: true },
    widgets: [{ id: "operations" }, { id: "compliance" }, { id: "vendors" }],
  },
  {
    workbench: "personal",
    entities: ["Person", "Project", "Process", "Memory", "Conversation", "Objective"],
    capabilities: [{ id: "task.create" }, { id: "memory.capture" }, { id: "calendar.sync" }],
    continuity: { conversations: true },
    widgets: [{ id: "tasks" }, { id: "calendar" }, { id: "memory" }],
  },
  BOOK_OF_RECORDS_WORKBENCH,
];
