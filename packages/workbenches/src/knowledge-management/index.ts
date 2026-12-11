import type { DomainWorkbenchDefinition } from "../types";
import { knowledgeManagementManifest } from "./manifest";
import { knowledgeManagementViews } from "./views";
import { knowledgeManagementEntities } from "./entities";
import { knowledgeManagementKPIs } from "./kpis";
import { knowledgeManagementSignals } from "./signals";
import { knowledgeManagementCapabilities } from "./capabilities";
import {
  knowledgeManagementTwins,
  knowledgeManagementWorkflows,
  knowledgeManagementRoles,
} from "./context";

export const knowledgeManagementWorkbench: DomainWorkbenchDefinition = {
  manifest: knowledgeManagementManifest,
  views: knowledgeManagementViews,
  entities: knowledgeManagementEntities,
  kpis: knowledgeManagementKPIs,
  signals: knowledgeManagementSignals,
  capabilities: knowledgeManagementCapabilities,
  roles: knowledgeManagementRoles,
  twins: knowledgeManagementTwins,
  workflows: knowledgeManagementWorkflows,
};

export {
  knowledgeManagementManifest,
  knowledgeManagementViews,
  knowledgeManagementEntities,
  knowledgeManagementKPIs,
  knowledgeManagementSignals,
  knowledgeManagementCapabilities,
  knowledgeManagementTwins,
  knowledgeManagementWorkflows,
  knowledgeManagementRoles,
};
