import type { DomainWorkbenchDefinition } from "../types";
import { revopsManifest } from "./manifest";
import { revopsViews } from "./views";
import { revopsEntities } from "./entities";
import { revopsKPIs } from "./kpis";
import { revopsSignals } from "./signals";
import { revopsCapabilities } from "./capabilities";
import { revopsTwins, revopsWorkflows, revopsRoles } from "./context";

export const revopsWorkbench: DomainWorkbenchDefinition = {
  manifest: revopsManifest,
  views: revopsViews,
  entities: revopsEntities,
  kpis: revopsKPIs,
  signals: revopsSignals,
  capabilities: revopsCapabilities,
  roles: revopsRoles,
  twins: revopsTwins,
  workflows: revopsWorkflows,
};

export {
  revopsManifest,
  revopsViews,
  revopsEntities,
  revopsKPIs,
  revopsSignals,
  revopsCapabilities,
  revopsTwins,
  revopsWorkflows,
  revopsRoles,
};
