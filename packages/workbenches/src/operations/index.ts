import type { DomainWorkbenchDefinition } from "../types";
import { operationsManifest } from "./manifest";
import { operationsViews } from "./views";
import { operationsEntities } from "./entities";
import { operationsKPIs } from "./kpis";
import { operationsSignals } from "./signals";
import { operationsCapabilities } from "./capabilities";
import { operationsTwins, operationsWorkflows, operationsRoles } from "./context";

export const operationsWorkbench: DomainWorkbenchDefinition = {
  manifest: operationsManifest,
  views: operationsViews,
  entities: operationsEntities,
  kpis: operationsKPIs,
  signals: operationsSignals,
  capabilities: operationsCapabilities,
  roles: operationsRoles,
  twins: operationsTwins,
  workflows: operationsWorkflows,
};

export {
  operationsManifest,
  operationsViews,
  operationsEntities,
  operationsKPIs,
  operationsSignals,
  operationsCapabilities,
  operationsTwins,
  operationsWorkflows,
  operationsRoles,
};
