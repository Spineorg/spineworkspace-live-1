import type { DomainWorkbenchDefinition } from "../types";
import { technicalAccountSuccessManifest } from "./manifest";
import { technicalAccountSuccessViews } from "./views";
import { technicalAccountSuccessEntities } from "./entities";
import { technicalAccountSuccessKPIs } from "./kpis";
import { technicalAccountSuccessSignals } from "./signals";
import { technicalAccountSuccessCapabilities } from "./capabilities";
import {
  technicalAccountSuccessTwins,
  technicalAccountSuccessWorkflows,
  technicalAccountSuccessRoles,
} from "./context";

export const technicalAccountSuccessWorkbench: DomainWorkbenchDefinition = {
  manifest: technicalAccountSuccessManifest,
  views: technicalAccountSuccessViews,
  entities: technicalAccountSuccessEntities,
  kpis: technicalAccountSuccessKPIs,
  signals: technicalAccountSuccessSignals,
  capabilities: technicalAccountSuccessCapabilities,
  roles: technicalAccountSuccessRoles,
  twins: technicalAccountSuccessTwins,
  workflows: technicalAccountSuccessWorkflows,
};

export {
  technicalAccountSuccessManifest,
  technicalAccountSuccessViews,
  technicalAccountSuccessEntities,
  technicalAccountSuccessKPIs,
  technicalAccountSuccessSignals,
  technicalAccountSuccessCapabilities,
  technicalAccountSuccessTwins,
  technicalAccountSuccessWorkflows,
  technicalAccountSuccessRoles,
};
