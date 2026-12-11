import type { DomainWorkbenchDefinition } from "../types";
import { engineeringManifest } from "./manifest";
import { engineeringViews } from "./views";
import { engineeringEntities } from "./entities";
import { engineeringKPIs } from "./kpis";
import { engineeringSignals } from "./signals";
import { engineeringCapabilities } from "./capabilities";
import { engineeringTwins, engineeringWorkflows, engineeringRoles } from "./context";

export const engineeringWorkbench: DomainWorkbenchDefinition = {
  manifest: engineeringManifest,
  views: engineeringViews,
  entities: engineeringEntities,
  kpis: engineeringKPIs,
  signals: engineeringSignals,
  capabilities: engineeringCapabilities,
  roles: engineeringRoles,
  twins: engineeringTwins,
  workflows: engineeringWorkflows,
};

export {
  engineeringManifest,
  engineeringViews,
  engineeringEntities,
  engineeringKPIs,
  engineeringSignals,
  engineeringCapabilities,
  engineeringTwins,
  engineeringWorkflows,
  engineeringRoles,
};
