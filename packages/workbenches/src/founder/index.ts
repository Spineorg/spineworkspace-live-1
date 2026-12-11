import type { DomainWorkbenchDefinition } from "../types";
import { founderManifest } from "./manifest";
import { founderViews } from "./views";
import { founderEntities } from "./entities";
import { founderKPIs } from "./kpis";
import { founderSignals } from "./signals";
import { founderCapabilities } from "./capabilities";
import { founderTwins, founderWorkflows, founderRoles } from "./context";

export const founderWorkbench: DomainWorkbenchDefinition = {
  manifest: founderManifest,
  views: founderViews,
  entities: founderEntities,
  kpis: founderKPIs,
  signals: founderSignals,
  capabilities: founderCapabilities,
  roles: founderRoles,
  twins: founderTwins,
  workflows: founderWorkflows,
};

export {
  founderManifest,
  founderViews,
  founderEntities,
  founderKPIs,
  founderSignals,
  founderCapabilities,
  founderTwins,
  founderWorkflows,
  founderRoles,
};
