/**
 * Surface Contract Types
 *
 * Core type definitions for surface contracts
 */

export interface SurfaceBackendContract {
  navId: string;
  route: string;
  label: string;
  projectionId: string;
  projectionVersion: string;
  primaryEntityType?: string;
  primaryTable?: string;
  supportingTables: string[];
  readMode: "entity" | "collection" | "projection" | "timeline" | "graph" | "aggregate";
  commands: SurfaceCommand[];
  runtime: SurfaceRuntime;
  availability: "mandatory" | "extension";
  scope: SurfaceScope;
  contractVersion: string;
}

export interface SurfaceCommand {
  commandId: string;
  commandVersion: string;
  capabilityId: string;
  authority: "user" | "manager" | "admin" | "human_approval" | "twin";
  governanceRequired: boolean;
}

export interface SurfaceRuntime {
  queue?: string;
  publishEvents?: SurfaceEventRef[];
  consumeEvents?: SurfaceEventSubscription[];
  stream?: string;
  webhookEnabled?: boolean;
  pollingEnabled?: boolean;
  syncDefinitionId?: string;
  idempotencyScope?: string;
  reprocessingPolicy?: "governed" | "automatic" | "manual";
}

export interface SurfaceEventRef {
  eventType: string;
  version: string;
}

export interface SurfaceEventSubscription {
  eventType: string;
  supportedVersions: string;
}

export interface SurfaceScope {
  tenant: boolean;
  workspace: boolean;
  user: boolean;
  role: boolean;
  department: boolean;
}

export type SurfaceAvailability = "mandatory" | "extension";
