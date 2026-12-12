import type { DomainWorkbenchDefinition } from "../types";
import { bookOfRecordsManifest } from "./manifest";
import { bookOfRecordsViews } from "./views";
import { bookOfRecordsEntities } from "./entities";
import { bookOfRecordsKPIs } from "./kpis";
import { bookOfRecordsSignals } from "./signals";
import { bookOfRecordsCapabilities } from "./capabilities";
import { bookOfRecordsTwins, bookOfRecordsWorkflows, bookOfRecordsRoles } from "./context";

export const bookOfRecordsWorkbench: DomainWorkbenchDefinition = {
  manifest: bookOfRecordsManifest,
  views: bookOfRecordsViews,
  entities: bookOfRecordsEntities,
  kpis: bookOfRecordsKPIs,
  signals: bookOfRecordsSignals,
  capabilities: bookOfRecordsCapabilities,
  roles: bookOfRecordsRoles,
  twins: bookOfRecordsTwins,
  workflows: bookOfRecordsWorkflows,
};

export {
  bookOfRecordsManifest,
  bookOfRecordsViews,
  bookOfRecordsEntities,
  bookOfRecordsKPIs,
  bookOfRecordsSignals,
  bookOfRecordsCapabilities,
  bookOfRecordsTwins,
  bookOfRecordsWorkflows,
  bookOfRecordsRoles,
};
