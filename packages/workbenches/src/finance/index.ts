import type { DomainWorkbenchDefinition } from "../types";
import { financeManifest } from "./manifest";
import { financeViews } from "./views";
import { financeEntities } from "./entities";
import { financeKPIs } from "./kpis";
import { financeSignals } from "./signals";
import { financeCapabilities } from "./capabilities";
import { financeTwins, financeWorkflows, financeRoles } from "./context";

export const financeWorkbench: DomainWorkbenchDefinition = {
  manifest: financeManifest,
  views: financeViews,
  entities: financeEntities,
  kpis: financeKPIs,
  signals: financeSignals,
  capabilities: financeCapabilities,
  roles: financeRoles,
  twins: financeTwins,
  workflows: financeWorkflows,
};

export {
  financeManifest,
  financeViews,
  financeEntities,
  financeKPIs,
  financeSignals,
  financeCapabilities,
  financeTwins,
  financeWorkflows,
  financeRoles,
};
