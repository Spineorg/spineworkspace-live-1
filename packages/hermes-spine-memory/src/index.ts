/**
 * Hermes Spine Memory — Main Exports
 *
 * CouchDB memory substrate for SpineWorkspace.
 * Provides namespace isolation, continuity object CRUD,
 * and Twin memory context switching primitives.
 *
 * Usage:
 *   import { CouchDbClient, ContinuityObjectStore, resolveNamespace, routeTwinMemory } from "@spineworkspace/hermes-spine-memory";
 */

// Client
export { CouchDbClient } from "./client.js";

// Namespace isolation & routing
export {
  buildDbName,
  buildNamespacePath,
  resolveNamespace,
  parseNamespacePath,
  dbNameFromPath,
  listMemoryDatabases,
  routeTwinMemory,
} from "./namespaces.js";

// Continuity Object CRUD
export {
  ContinuityObjectStore,
  createContinuityObject,
  generateObjectId,
  subjectIdForScope,
  CURRENT_SCHEMA_VERSION,
} from "./continuity-objects.js";

// Types
export type {
  CouchDbConfig,
  CouchDbResponse,
  MemoryScope,
  MemorySubjectType,
  Namespace,
  ResolveNamespaceInput,
  SpineDocument,
  ContinuityObjectType,
  ContinuityObject,
  BusinessContextRef,
  GroundingState,
  GroundingFreshness,
  LineageEntry,
  ObjectReference,
  OperationalRealizationContent,
  GovernanceOutcomeContent,
  DeploymentLineageContent,
  CustomerContinuityStateContent,
  OrganizationalSynthesisContent,
  ContinuityTransitionContent,
  MangoSelector,
  MangoQueryOptions,
  MangoQueryResult,
  ViewQueryOptions,
  ViewQueryResult,
  TwinMemoryContext,
  TwinMemoryPayload,
} from "./types.js";
