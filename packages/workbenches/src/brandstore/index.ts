import type { DomainWorkbenchDefinition } from "../types";
import { brandstoreManifest } from "./manifest";
import { brandstoreViews } from "./views";
import { brandstoreEntities } from "./entities";
import { brandstoreKPIs } from "./kpis";
import { brandstoreSignals } from "./signals";
import { brandstoreCapabilities } from "./capabilities";
import { brandstoreTwins, brandstoreWorkflows, brandstoreRoles } from "./context";

export const brandstoreWorkbench: DomainWorkbenchDefinition = {
  manifest: brandstoreManifest,
  views: brandstoreViews,
  entities: brandstoreEntities,
  kpis: brandstoreKPIs,
  signals: brandstoreSignals,
  capabilities: brandstoreCapabilities,
  roles: brandstoreRoles,
  twins: brandstoreTwins,
  workflows: brandstoreWorkflows,
};

export {
  brandstoreManifest,
  brandstoreViews,
  brandstoreEntities,
  brandstoreKPIs,
  brandstoreSignals,
  brandstoreCapabilities,
  brandstoreTwins,
  brandstoreWorkflows,
  brandstoreRoles,
};
