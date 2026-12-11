import type { DomainWorkbenchDefinition } from "../types";
import { productManifest } from "./manifest";
import { productViews } from "./views";
import { productEntities } from "./entities";
import { productKPIs } from "./kpis";
import { productSignals } from "./signals";
import { productCapabilities } from "./capabilities";
import { productTwins, productWorkflows, productRoles } from "./context";

export const productWorkbench: DomainWorkbenchDefinition = {
  manifest: productManifest,
  views: productViews,
  entities: productEntities,
  kpis: productKPIs,
  signals: productSignals,
  capabilities: productCapabilities,
  roles: productRoles,
  twins: productTwins,
  workflows: productWorkflows,
};

export {
  productManifest,
  productViews,
  productEntities,
  productKPIs,
  productSignals,
  productCapabilities,
  productTwins,
  productWorkflows,
  productRoles,
};
