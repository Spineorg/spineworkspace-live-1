import type { DomainWorkbenchDefinition } from "../types";
import { businessIntelligenceManifest } from "./manifest";
import { businessIntelligenceViews } from "./views";
import { businessIntelligenceEntities } from "./entities";
import { businessIntelligenceKPIs } from "./kpis";
import { businessIntelligenceSignals } from "./signals";
import { businessIntelligenceCapabilities } from "./capabilities";
import {
  businessIntelligenceTwins,
  businessIntelligenceWorkflows,
  businessIntelligenceRoles,
} from "./context";

export const businessIntelligenceWorkbench: DomainWorkbenchDefinition = {
  manifest: businessIntelligenceManifest,
  views: businessIntelligenceViews,
  entities: businessIntelligenceEntities,
  kpis: businessIntelligenceKPIs,
  signals: businessIntelligenceSignals,
  capabilities: businessIntelligenceCapabilities,
  roles: businessIntelligenceRoles,
  twins: businessIntelligenceTwins,
  workflows: businessIntelligenceWorkflows,
};

export {
  businessIntelligenceManifest,
  businessIntelligenceViews,
  businessIntelligenceEntities,
  businessIntelligenceKPIs,
  businessIntelligenceSignals,
  businessIntelligenceCapabilities,
  businessIntelligenceTwins,
  businessIntelligenceWorkflows,
  businessIntelligenceRoles,
};
