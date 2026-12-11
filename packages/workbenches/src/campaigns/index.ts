import type { DomainWorkbenchDefinition } from "../types";
import { campaignsManifest } from "./manifest";
import { campaignsViews } from "./views";
import { campaignsEntities } from "./entities";
import { campaignsKPIs } from "./kpis";
import { campaignsSignals } from "./signals";
import { campaignsCapabilities } from "./capabilities";
import { campaignsTwins, campaignsWorkflows, campaignsRoles } from "./context";

export const campaignsWorkbench: DomainWorkbenchDefinition = {
  manifest: campaignsManifest,
  views: campaignsViews,
  entities: campaignsEntities,
  kpis: campaignsKPIs,
  signals: campaignsSignals,
  capabilities: campaignsCapabilities,
  roles: campaignsRoles,
  twins: campaignsTwins,
  workflows: campaignsWorkflows,
};

export {
  campaignsManifest,
  campaignsViews,
  campaignsEntities,
  campaignsKPIs,
  campaignsSignals,
  campaignsCapabilities,
  campaignsTwins,
  campaignsWorkflows,
  campaignsRoles,
};
