import type { DomainWorkbenchDefinition } from "../types";
import { csManifest } from "./manifest";
import { csViews } from "./views";
import { csEntities } from "./entities";
import { csKPIs } from "./kpis";
import { csSignals } from "./signals";
import { csCapabilities } from "./capabilities";
import { csTwins, csWorkflows, csRoles } from "./context";

export const csWorkbench: DomainWorkbenchDefinition = {
  manifest: csManifest,
  views: csViews,
  entities: csEntities,
  kpis: csKPIs,
  signals: csSignals,
  capabilities: csCapabilities,
  roles: csRoles,
  twins: csTwins,
  workflows: csWorkflows,
};

export {
  csManifest,
  csViews,
  csEntities,
  csKPIs,
  csSignals,
  csCapabilities,
  csTwins,
  csWorkflows,
  csRoles,
};
