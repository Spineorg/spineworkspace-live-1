import type { DomainWorkbenchDefinition } from "../types";
import { salesManifest } from "./manifest";
import { salesViews } from "./views";
import { salesEntities } from "./entities";
import { salesKPIs } from "./kpis";
import { salesSignals } from "./signals";
import { salesCapabilities } from "./capabilities";
import { salesTwins, salesWorkflows, salesRoles } from "./context";

export const salesWorkbench: DomainWorkbenchDefinition = {
  manifest: salesManifest,
  views: salesViews,
  entities: salesEntities,
  kpis: salesKPIs,
  signals: salesSignals,
  capabilities: salesCapabilities,
  roles: salesRoles,
  twins: salesTwins,
  workflows: salesWorkflows,
};

export {
  salesManifest,
  salesViews,
  salesEntities,
  salesKPIs,
  salesSignals,
  salesCapabilities,
  salesTwins,
  salesWorkflows,
  salesRoles,
};
