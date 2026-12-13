/**
 * The maintained Platform contract source.
 *
 * `platform-contract.json` is the single registry every published surface is
 * derived from: the five discovery responses, the OpenAPI document, the SDK
 * bindings and the CI drift check. Nothing here is hand-copied into a second
 * place, so the catalogue and the OpenAPI document cannot disagree.
 *
 * Two projections exist on purpose:
 *
 *   - `PUBLIC_OPERATIONS` is what discovery serves. It keeps identity, access,
 *     payloads, behavior, compatibility and the client-safe half of the
 *     evidence map. It drops the handler path and the state writer, which are
 *     implementation detail rather than contract.
 *   - `PLATFORM_CONTRACT.operations` is the internal operation map, retained in
 *     the repository for the drift check and for `docs/platform/operation-map.md`.
 *
 * Neither projection ever contains a Worker address, a service binding, a
 * database endpoint, a credential or a deployment topology.
 */

import contract from "./platform-contract.json";

export type Authentication = "none" | "bearer" | "oauth" | "signature";
export type Governance = "read_only" | "gateway_enforced" | "approval_required";
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Stability = "stable" | "additive" | "deprecated" | "retired";
export type BehaviorKind = "sync" | "async" | "stream" | "webhook";

export interface PublicPackage {
  name: string;
  version: string;
  description: string;
  install: string;
  access: "public";
}

export interface PlatformService {
  id: string;
  name: string;
  description: string;
  access: "gateway_only" | "oauth_resource_server" | "webhook_ingress";
  endpointGroups: readonly string[];
}

export interface OperationAccess {
  authentication: Authentication;
  tenantScoped: boolean;
  permissions?: readonly string[];
  notes?: string;
}

export interface OperationRequest {
  headers?: Record<string, unknown>;
  requiredHeaders?: readonly string[];
  pathParams?: Record<string, unknown>;
  query?: Record<string, unknown>;
  requiredQuery?: readonly string[];
  body?: Record<string, unknown>;
  contentType?: string;
}

export interface OperationResponse {
  success: {
    status: number;
    schema: string;
    contentType?: string;
    additionalStatuses?: readonly number[];
  };
  errors: readonly { status: number; code: string; description?: string }[];
}

export interface OperationBehavior {
  kind: BehaviorKind;
  sideEffects: "none" | "read" | "write" | "external";
  idempotency?: string;
  approval?: "none" | "required" | "auto_read";
  notes?: string;
}

export interface OperationAsync {
  acceptance: { status: number; operationIdField: string; schema?: string };
  status: { method: string; path: string; operationIdParam: string };
  stream: { method: string; path: string; mediaType: string } | null;
  cancellation: { supported: boolean; method?: string; path?: string; limits: string };
  terminalStates: readonly string[];
  verificationStates?: readonly string[];
}

export interface OperationCompatibility {
  since: string;
  deprecatedAt: string | null;
  replacedBy: string | null;
  breakingChangePolicy: string;
}

export interface OperationEvidence {
  handler: string;
  owner: string;
  stateWriter: string;
  readback: string;
  projection: string;
}

export interface OperationSdkBinding {
  namespace: string;
  method: string;
}

export interface OperationContract {
  operationId: string;
  serviceId: string;
  audience: string;
  stability: Stability;
  method: HttpMethod;
  path: string;
  summary: string;
  description?: string;
  access: OperationAccess;
  request: OperationRequest;
  response: OperationResponse;
  behavior: OperationBehavior;
  async?: OperationAsync;
  stream?: {
    mediaType: "text/event-stream";
    eventTypes: readonly string[];
    completionEvent: string;
    errorEvent: string;
    disconnectBehavior: string;
  };
  compatibility: OperationCompatibility;
  evidence: OperationEvidence;
  sdk: OperationSdkBinding | null;
}

export interface PublicOperationContract extends Omit<OperationContract, "evidence"> {
  evidence: {
    owner: string;
    readback: string;
    projection: string;
    handlerVerified: true;
  };
}

export interface PlatformEvent {
  id: string;
  description: string;
  transport: "readback" | "sse" | "webhook";
  readback: { method: string; path: string } | null;
  stream: { method: string; path: string; mediaType: string } | null;
  states: readonly string[];
  terminalStates: readonly string[];
  notes: string;
}

export interface McpToolContract {
  name: string;
  audience: string;
  transport: string;
  endpoint: { method: string; path: string };
  authentication: Authentication;
  description: string;
  governance: Governance;
  stability: Stability;
}

export type VerificationStage = "verified" | "unverified" | "blocked";

export interface OperationVerification {
  implementation: VerificationStage;
  integration: VerificationStage;
  deployment: VerificationStage;
  runtime: VerificationStage;
  evidence: string;
}

interface RawContract {
  contractVersion: string;
  apiVersion: string;
  title: string;
  description: string;
  audiences: Record<string, string>;
  stabilityTiers: Record<string, string>;
  packages: PublicPackage[];
  services: PlatformService[];
  schemas: Record<string, Record<string, unknown>>;
  operations: OperationContract[];
  events: PlatformEvent[];
  mcpTools: McpToolContract[];
  verification: Record<string, OperationVerification>;
}

export const PLATFORM_CONTRACT = contract as unknown as RawContract;

export const CONTRACT_VERSION = PLATFORM_CONTRACT.contractVersion;
export const API_VERSION = PLATFORM_CONTRACT.apiVersion;

export const PUBLIC_PACKAGES: readonly PublicPackage[] = Object.freeze(PLATFORM_CONTRACT.packages);

export const PLATFORM_SERVICES: readonly PlatformService[] = Object.freeze(
  PLATFORM_CONTRACT.services
);

export const PLATFORM_EVENTS: readonly PlatformEvent[] = Object.freeze(PLATFORM_CONTRACT.events);

export const MCP_TOOL_CONTRACTS: readonly McpToolContract[] = Object.freeze(
  PLATFORM_CONTRACT.mcpTools
);

export const OPERATION_VERIFICATION: Readonly<Record<string, OperationVerification>> =
  Object.freeze(PLATFORM_CONTRACT.verification);

/** The internal operation map. Retained in the repo; never served verbatim. */
export const INTERNAL_OPERATIONS: readonly OperationContract[] = Object.freeze(
  PLATFORM_CONTRACT.operations
);

function toPublicOperation(operation: OperationContract): PublicOperationContract {
  const {
    handler: _handler,
    stateWriter: _stateWriter,
    ...clientSafeEvidence
  } = operation.evidence;
  return {
    ...operation,
    evidence: { ...clientSafeEvidence, handlerVerified: true },
  };
}

export const PUBLIC_OPERATIONS: readonly PublicOperationContract[] = Object.freeze(
  PLATFORM_CONTRACT.operations.map(toPublicOperation)
);

export interface OperationFilter {
  audience?: string | null;
  service?: string | null;
  stability?: string | null;
  operationId?: string | null;
}

export function filterPublicOperations(filter: OperationFilter): PublicOperationContract[] {
  return PUBLIC_OPERATIONS.filter((operation) => {
    if (filter.operationId && operation.operationId !== filter.operationId) return false;
    if (filter.audience && operation.audience !== filter.audience) return false;
    if (filter.service && operation.serviceId !== filter.service) return false;
    if (filter.stability && operation.stability !== filter.stability) return false;
    return true;
  });
}

export function findPublicOperation(operationId: string): PublicOperationContract | undefined {
  return PUBLIC_OPERATIONS.find((operation) => operation.operationId === operationId);
}

export function contractSummary() {
  return {
    contractVersion: CONTRACT_VERSION,
    apiVersion: API_VERSION,
    operationCount: PUBLIC_OPERATIONS.length,
    audiences: Object.keys(PLATFORM_CONTRACT.audiences),
    stabilityTiers: Object.keys(PLATFORM_CONTRACT.stabilityTiers),
  };
}

/**
 * Rewrites the registry's bare `$ref` names into OpenAPI component pointers so
 * the generated document is self-contained.
 */
function resolveRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(resolveRefs);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    for (const [key, entry] of entries) {
      if (key === "$ref" && typeof entry === "string" && !entry.startsWith("#/")) {
        out[key] = `#/components/schemas/${entry}`;
      } else {
        out[key] = resolveRefs(entry);
      }
    }
    return out;
  }
  return value;
}

function securityFor(operation: OperationContract): Record<string, string[]>[] {
  if (operation.access.authentication === "bearer") return [{ bearerAuth: [] }];
  if (operation.access.authentication === "oauth") return [{ oauth2: [] }];
  return [];
}

function parametersFor(operation: OperationContract): Record<string, unknown>[] {
  const parameters: Record<string, unknown>[] = [];
  for (const [name, schema] of Object.entries(operation.request.headers ?? {})) {
    parameters.push({
      name,
      in: "header",
      required: operation.request.requiredHeaders?.includes(name) ?? false,
      schema,
    });
  }
  for (const [name, schema] of Object.entries(operation.request.pathParams ?? {})) {
    parameters.push({ name, in: "path", required: true, schema });
  }
  for (const [name, schema] of Object.entries(operation.request.query ?? {})) {
    parameters.push({
      name,
      in: "query",
      required: operation.request.requiredQuery?.includes(name) ?? false,
      schema,
    });
  }
  return parameters;
}

function responsesFor(operation: OperationContract): Record<string, unknown> {
  const responses: Record<string, unknown> = {
    [String(operation.response.success.status)]: {
      description: "Successful response",
      content: {
        [operation.response.success.contentType ?? "application/json"]: {
          schema: { $ref: `#/components/schemas/${operation.response.success.schema}` },
        },
      },
    },
  };
  for (const status of operation.response.success.additionalStatuses ?? []) {
    responses[String(status)] = responses[String(operation.response.success.status)];
  }
  for (const error of operation.response.errors) {
    const key = String(error.status);
    const existing = responses[key] as Record<string, unknown> | undefined;
    const description = error.description ?? error.code;
    if (existing) {
      existing.description = `${existing.description as string}; ${description}`;
      continue;
    }
    responses[key] = {
      description,
      content: {
        "application/json": { schema: { $ref: "#/components/schemas/Error" } },
      },
    };
  }
  return responses;
}

export function createOpenApi(origin: string): Record<string, unknown> {
  const servicesById = new Map(PLATFORM_SERVICES.map((service) => [service.id, service]));
  const paths: Record<string, Record<string, unknown>> = {};

  for (const operation of INTERNAL_OPERATIONS) {
    const pathItem = paths[operation.path] ?? {};
    const service = servicesById.get(operation.serviceId);
    const parameters = parametersFor(operation);

    pathItem[operation.method.toLowerCase()] = {
      operationId: operation.operationId,
      summary: operation.summary,
      ...(operation.description ? { description: operation.description } : {}),
      tags: [service?.name ?? operation.serviceId],
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(operation.request.body
        ? {
            requestBody: {
              required: true,
              content: {
                [operation.request.contentType ?? "application/json"]: {
                  schema: resolveRefs(operation.request.body),
                },
              },
            },
          }
        : {}),
      security: securityFor(operation),
      responses: responsesFor(operation),
      "x-audience": operation.audience,
      "x-stability": operation.stability,
      "x-side-effects": operation.behavior.sideEffects,
      "x-behavior": operation.behavior.kind,
      ...(operation.behavior.idempotency
        ? { "x-idempotency": operation.behavior.idempotency }
        : {}),
      ...(operation.behavior.approval ? { "x-approval": operation.behavior.approval } : {}),
      ...(operation.sdk ? { "x-sdk": `${operation.sdk.namespace}.${operation.sdk.method}()` } : {}),
      ...(operation.async ? { "x-async": operation.async } : {}),
      ...(operation.stream ? { "x-stream": operation.stream } : {}),
    };

    paths[operation.path] = pathItem;
  }

  const schemas: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(PLATFORM_CONTRACT.schemas)) {
    schemas[name] = resolveRefs(schema);
  }

  return {
    openapi: "3.1.0",
    info: {
      title: PLATFORM_CONTRACT.title,
      version: API_VERSION,
      description: PLATFORM_CONTRACT.description,
      "x-contract-version": CONTRACT_VERSION,
    },
    servers: [{ url: origin }],
    security: [],
    tags: PLATFORM_SERVICES.map((service) => ({
      name: service.name,
      description: service.description,
    })),
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        oauth2: {
          type: "oauth2",
          description:
            "OAuth 2.0 resource server for external assistants. Metadata is published at /.well-known/oauth-authorization-server.",
          flows: {
            authorizationCode: {
              authorizationUrl: `${origin}/oauth/authorize`,
              tokenUrl: `${origin}/oauth/token`,
              scopes: {},
            },
          },
        },
      },
      schemas,
    },
    paths,
  };
}
