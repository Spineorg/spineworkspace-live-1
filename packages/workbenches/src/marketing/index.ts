import type { DomainWorkbenchDefinition } from "../types";
import { marketingManifest } from "./manifest";
import { marketingViews } from "./views";
import { marketingEntities } from "./entities";
import { marketingKPIs } from "./kpis";
import { marketingSignals } from "./signals";
import { marketingCapabilities } from "./capabilities";
import { marketingTwins, marketingWorkflows, marketingRoles } from "./context";

export const marketingWorkbench: DomainWorkbenchDefinition = {
  manifest: marketingManifest,
  views: marketingViews,
  entities: marketingEntities,
  kpis: marketingKPIs,
  signals: marketingSignals,
  capabilities: marketingCapabilities,
  roles: marketingRoles,
  twins: marketingTwins,
  workflows: marketingWorkflows,
};

export {
  marketingManifest,
  marketingViews,
  marketingEntities,
  marketingKPIs,
  marketingSignals,
  marketingCapabilities,
  marketingTwins,
  marketingWorkflows,
  marketingRoles,
};
