import type { DomainWorkbenchDefinition } from "../types";
import { supportManifest } from "./manifest";
import { supportViews } from "./views";
import { supportEntities } from "./entities";
import { supportKPIs } from "./kpis";
import { supportSignals } from "./signals";
import { supportCapabilities } from "./capabilities";
import { supportTwins, supportWorkflows, supportRoles } from "./context";

export const supportWorkbench: DomainWorkbenchDefinition = {
  manifest: supportManifest,
  views: supportViews,
  entities: supportEntities,
  kpis: supportKPIs,
  signals: supportSignals,
  capabilities: supportCapabilities,
  roles: supportRoles,
  twins: supportTwins,
  workflows: supportWorkflows,
};

export {
  supportManifest,
  supportViews,
  supportEntities,
  supportKPIs,
  supportSignals,
  supportCapabilities,
  supportTwins,
  supportWorkflows,
  supportRoles,
};
