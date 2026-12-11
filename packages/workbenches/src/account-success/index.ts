import type { DomainWorkbenchDefinition } from "../types";
import { accountSuccessManifest } from "./manifest";
import { accountSuccessViews } from "./views";
import { accountSuccessEntities } from "./entities";
import { accountSuccessKPIs } from "./kpis";
import { accountSuccessSignals } from "./signals";
import { accountSuccessCapabilities } from "./capabilities";
import { accountSuccessTwins, accountSuccessWorkflows, accountSuccessRoles } from "./context";

export const accountSuccessWorkbench: DomainWorkbenchDefinition = {
  manifest: accountSuccessManifest,
  views: accountSuccessViews,
  entities: accountSuccessEntities,
  kpis: accountSuccessKPIs,
  signals: accountSuccessSignals,
  capabilities: accountSuccessCapabilities,
  roles: accountSuccessRoles,
  twins: accountSuccessTwins,
  workflows: accountSuccessWorkflows,
};

export {
  accountSuccessManifest,
  accountSuccessViews,
  accountSuccessEntities,
  accountSuccessKPIs,
  accountSuccessSignals,
  accountSuccessCapabilities,
  accountSuccessTwins,
  accountSuccessWorkflows,
  accountSuccessRoles,
};
