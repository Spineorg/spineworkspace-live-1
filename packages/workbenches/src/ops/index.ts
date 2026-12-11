import type { DomainWorkbenchDefinition } from "../types";
import { opsManifest } from "./manifest";
import { opsViews } from "./views";
import { opsEntities } from "./entities";
import { opsKPIs } from "./kpis";
import { opsSignals } from "./signals";
import { opsCapabilities } from "./capabilities";
import { opsTwins, opsWorkflows, opsRoles } from "./context";

export const opsWorkbench: DomainWorkbenchDefinition = {
  manifest: opsManifest,
  views: opsViews,
  entities: opsEntities,
  kpis: opsKPIs,
  signals: opsSignals,
  capabilities: opsCapabilities,
  roles: opsRoles,
  twins: opsTwins,
  workflows: opsWorkflows,
};

export {
  opsManifest,
  opsViews,
  opsEntities,
  opsKPIs,
  opsSignals,
  opsCapabilities,
  opsTwins,
  opsWorkflows,
  opsRoles,
};
